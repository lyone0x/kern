package workspace

import (
	"context"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

// HiddenEntry is the common discovery policy for tree, index, watcher and CLI.
// Explicitly mounted roots are exempt; callers only apply this to descendants.
func HiddenEntry(entry fs.DirEntry) (bool, error) {
	if strings.HasPrefix(entry.Name(), ".") {
		return true, nil
	}
	info, err := entry.Info()
	if err != nil {
		return false, err
	}
	return platform.Hidden(info), nil
}

// VisiblePath checks ancestors relative to each mounted root (an inner root is
// independently visible). This is discovery, never authorization.
func VisiblePath(name string, roots []string, showHidden bool) bool {
	if showHidden {
		return true
	}
	candidates := []string{}
	for _, root := range roots {
		if platform.Within(name, root) {
			candidates = append(candidates, root)
		}
	}
	if len(candidates) == 0 {
		candidates = append(candidates, filepath.VolumeName(name)+string(filepath.Separator))
	}
	for _, root := range candidates {
		visible := true
		for current := filepath.Clean(name); platform.Key(current) != platform.Key(root); current = filepath.Dir(current) {
			info, err := os.Lstat(current)
			if err != nil || strings.HasPrefix(filepath.Base(current), ".") || platform.Hidden(info) {
				visible = false
				break
			}
			if filepath.Dir(current) == current {
				break
			}
		}
		if visible {
			return true
		}
	}
	return false
}

// WalkDirectory keeps a root handle during discovery, so an ancestor changed
// into a link cannot make an incremental refresh enumerate outside the mount.
func WalkDirectory(ctx context.Context, root, scope string, showHidden bool, depth int, visit func(string, fs.DirEntry) error) error {
	resolved, err := platform.Canonical(scope)
	if err != nil {
		return err
	}
	if platform.Key(resolved) != platform.Key(scope) || !platform.Within(resolved, root) {
		return errs.New("OUT_OF_WORKSPACE", "发现目录已移出授权范围。", nil)
	}
	boundary, err := os.OpenRoot(root)
	if err != nil {
		return err
	}
	defer boundary.Close()
	rel, err := filepath.Rel(root, scope)
	if err != nil {
		return err
	}
	subtree, err := boundary.OpenRoot(rel)
	if err != nil {
		return err
	}
	defer subtree.Close()
	return Walk(ctx, subtree.FS(), showHidden, depth, visit)
}

// Walk streams batches of directory entries with one caller-owned worker. No
// content reads, symbolic links, or directory-name blacklist. Depth is a public
// list constraint (0 means unlimited); the safety ceiling bounds open handles.
func Walk(ctx context.Context, filesystem fs.FS, showHidden bool, depth int, visit func(string, fs.DirEntry) error) error {
	var walk func(string, int) error
	walk = func(dir string, level int) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if level > 256 {
			return errs.New("RESOURCE_LIMIT", "目录层级过深，请固定更具体的目录。", dir)
		}
		file, err := filesystem.Open(dir)
		if err != nil {
			return err
		}
		defer file.Close()
		reader, ok := file.(fs.ReadDirFile)
		if !ok {
			return errs.New("READ_FAILED", "无法枚举目录。", dir)
		}
		for {
			entries, readErr := reader.ReadDir(128)
			for _, entry := range entries {
				if err = ctx.Err(); err != nil {
					return err
				}
				// Junctions are ModeIrregular on modern Go/Windows. Only
				// ordinary files and directories participate in discovery.
				if !entry.IsDir() && !entry.Type().IsRegular() {
					continue
				}
				hidden, hiddenErr := HiddenEntry(entry)
				if hiddenErr != nil {
					if os.IsNotExist(hiddenErr) {
						continue
					}
					return hiddenErr
				}
				if hidden && !showHidden {
					continue
				}
				name := path.Join(dir, entry.Name())
				if err = visit(name, entry); err == fs.SkipDir {
					continue
				} else if err != nil {
					return err
				}
				if entry.IsDir() && (depth == 0 || level+1 < depth) {
					if err = walk(name, level+1); err != nil && !os.IsNotExist(err) {
						return err
					}
				}
			}
			if readErr == io.EOF {
				return nil
			}
			if readErr != nil {
				return readErr
			}
		}
	}
	return walk(".", 0)
}
