package cli

import (
	"bytes"
	"context"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/search"
	"github.com/lyone0x/kern/internal/workspace"
)

func denied() error {
	return errs.New("OUT_OF_WORKSPACE", "文件不在已授权的工作区内。", nil)
}
func openBoundary(dir string) (*os.Root, error) {
	resolved, err := platform.Canonical(dir)
	if err != nil {
		return nil, err
	}
	if platform.Key(resolved) != platform.Key(dir) {
		return nil, denied()
	}
	r, err := os.OpenRoot(resolved)
	return r, errs.Wrap(err, "READ_FAILED", "无法打开授权目录。")
}

// Keep the verified parent handle through the final IO rather than authorizing
// an absolute string and opening it again at write time.
type target struct {
	parent     *os.Root
	name, path string
}

func locate(allowed []string, path string) (*target, error) {
	if !filepath.IsAbs(path) {
		return nil, errs.New("INVALID_PATH", "请指定 Markdown 文件的绝对路径。", nil)
	}
	if !workspace.MarkdownFile(path) {
		return nil, errs.New("INVALID_PATH", "只支持 Markdown 文档。", nil)
	}
	for _, base := range allowed {
		if !platform.Within(path, base) {
			continue
		}
		root, err := openBoundary(base)
		if err != nil {
			return nil, err
		}
		canonical, err := platform.Canonical(path)
		if err != nil {
			root.Close()
			return nil, err
		}
		if !platform.Within(canonical, base) || !workspace.MarkdownFile(canonical) {
			root.Close()
			continue
		}
		rel, err := filepath.Rel(base, canonical)
		if err != nil || !filepath.IsLocal(rel) {
			root.Close()
			return nil, denied()
		}
		name := filepath.Base(rel)
		if err := platform.ValidateName(name); err != nil {
			root.Close()
			return nil, err
		}
		dir, err := root.OpenRoot(filepath.Dir(rel))
		root.Close()
		if err != nil {
			return nil, errs.Wrap(err, "INVALID_PATH", "无法打开文档的父目录。")
		}
		return &target{dir, name, canonical}, nil
	}
	return nil, denied()
}
func (t *target) read() ([]byte, os.FileMode, error) {
	f, err := t.parent.Open(t.name)
	if err != nil {
		return nil, 0, errs.Wrap(err, "READ_FAILED", "无法读取文档。")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, 0, err
	}
	if !info.Mode().IsRegular() {
		return nil, 0, errs.New("INVALID_PATH", "请选择普通文件。", nil)
	}
	raw, err := io.ReadAll(f)
	if err != nil {
		return nil, 0, err
	}
	if !utf8.Valid(raw) || bytes.IndexByte(raw, 0) >= 0 {
		return nil, 0, errs.New("BINARY_FILE", "文档不是 UTF-8 文本。", nil)
	}
	return raw, info.Mode().Perm(), nil
}
func readMarkdown(allowed []string, path string) ([]byte, error) {
	t, err := locate(allowed, path)
	if err != nil {
		return nil, err
	}
	defer t.parent.Close()
	raw, _, err := t.read()
	return raw, err
}

// Collect only paths, never file contents. No symlink traversal; root/subdir
// narrow the configured scope and are never additional authorization.
func inventory(ctx context.Context, allowed []string, requested, sub string, depth int) ([]search.File, error) {
	if depth < 0 || (sub != "" && (requested == "" || !filepath.IsLocal(sub))) {
		return nil, errs.New("INVALID_ARGUMENT", "subdir 需要 root 且必须是其相对子目录；depth 不能为负。", nil)
	}
	bases := allowed
	if requested != "" {
		if !filepath.IsAbs(requested) {
			return nil, denied()
		}
		want := filepath.Join(requested, sub)
		bases = nil
		for _, r := range allowed {
			if platform.Within(want, r) {
				bases = append(bases, want)
				break
			}
			if platform.Within(r, want) {
				bases = append(bases, r)
			}
		}
		if len(bases) == 0 {
			return nil, denied()
		}
	}
	result := []search.File{}
	seen := map[string]bool{}
	for _, base := range bases {
		root, err := openBoundary(base)
		if err != nil {
			return nil, err
		}
		err = fs.WalkDir(root.FS(), ".", func(name string, e fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if err = ctx.Err(); err != nil {
				return err
			}
			if name == "." {
				return nil
			}
			if e.Type()&os.ModeSymlink != 0 {
				return nil
			}
			if e.IsDir() {
				if workspace.IgnoredDir(e.Name()) || (depth > 0 && strings.Count(name, "/")+1 >= depth) {
					return fs.SkipDir
				}
				return nil
			}
			if e.Type().IsRegular() && workspace.MarkdownFile(name) {
				path := filepath.Join(base, filepath.FromSlash(name))
				key := platform.Key(path)
				if !seen[key] {
					result = append(result, search.File{Path: path, RootPath: base, Name: e.Name()})
					seen[key] = true
				}
			}
			return nil
		})
		root.Close()
		if err != nil {
			return nil, errs.Wrap(err, "READ_FAILED", "未能枚举工作区。")
		}
	}
	slices.SortFunc(result, func(a, b search.File) int { return strings.Compare(a.Path, b.Path) })
	return result, nil
}
