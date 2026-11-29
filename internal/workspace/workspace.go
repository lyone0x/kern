// Package workspace owns mounted roots and shallow, recoverable file operations.
package workspace

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

type Entry struct {
	Path   string `json:"path"`
	Name   string `json:"name"`
	IsDir  bool   `json:"isDir"`
	Hidden bool   `json:"hidden"`
}
type Service struct {
	state *appstate.Store
	mu    sync.Mutex
}

func New(state *appstate.Store) *Service { return &Service{state: state} }
func (s *Service) GetWorkspaces() ([]string, error) {
	c, err := s.state.LoadConfig()
	return c.Roots, err
}
func (s *Service) SetShowHidden(ctx context.Context, show bool) error {
	_, err := s.state.ChangeConfig(ctx, func(c *appstate.Config) error { c.ShowHidden = show; return nil })
	return err
}
func (s *Service) AddRoot(ctx context.Context, path string) ([]string, error) {
	root, err := platform.Canonical(path)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(root)
	if err != nil {
		return nil, errs.Wrap(err, "READ_FAILED", "无法打开目录。")
	}
	if !info.IsDir() {
		return nil, errs.New("INVALID_PATH", "请选择文件夹。", nil)
	}
	config, err := s.state.ChangeConfig(ctx, func(c *appstate.Config) error {
		for _, r := range c.Roots {
			if platform.Key(r) == platform.Key(root) {
				return nil
			}
		}
		c.Roots = append(c.Roots, root)
		return nil
	})
	return config.Roots, err
}
func (s *Service) RemoveRoot(ctx context.Context, path string) ([]string, error) {
	// A missing root can still be unmounted without touching the filesystem.
	config, err := s.state.ChangeConfig(ctx, func(c *appstate.Config) error {
		roots := []string{}
		for _, r := range c.Roots {
			if platform.Key(r) != platform.Key(path) {
				roots = append(roots, r)
			}
		}
		c.Roots = roots
		return nil
	})
	return config.Roots, err
}
func (s *Service) PinFileDir(ctx context.Context, path string) ([]string, error) {
	canonical, err := platform.Canonical(path)
	if err != nil {
		return nil, err
	}
	return s.AddRoot(ctx, filepath.Dir(canonical))
}
func (s *Service) checked(path string, mutate bool) (string, error) {
	canonical, err := platform.Canonical(path)
	if err != nil {
		return "", err
	}
	roots, err := s.GetWorkspaces()
	if err != nil {
		return "", err
	}
	inside := false
	for _, root := range roots {
		if mutate && platform.Within(root, canonical) {
			return "", errs.New("INVALID_PATH", "请先移除受影响的目录挂载，再操作此目录。", nil)
		}
		if platform.Within(canonical, root) {
			inside = true
		}
	}
	if !inside {
		return "", errs.New("OUT_OF_WORKSPACE", "该路径不在已挂载目录中。", nil)
	}
	return canonical, nil
}
func MarkdownFile(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	return ext == ".md" || ext == ".markdown"
}
func (s *Service) ListDir(ctx context.Context, path string) ([]Entry, error) {
	dir, err := s.checked(path, false)
	if err != nil {
		return nil, err
	}
	config, err := s.state.LoadConfig()
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, errs.Wrap(err, "READ_FAILED", "无法读取目录。")
	}
	result := []Entry{}
	for _, entry := range entries {
		if err = ctx.Err(); err != nil {
			return nil, err
		}
		if !entry.IsDir() && !entry.Type().IsRegular() {
			continue
		}
		hidden, hiddenErr := HiddenEntry(entry)
		if hiddenErr != nil {
			if os.IsNotExist(hiddenErr) {
				continue
			}
			return nil, hiddenErr
		}
		if hidden && !config.ShowHidden {
			continue
		}
		if !entry.IsDir() && !MarkdownFile(entry.Name()) {
			continue
		}
		result = append(result, Entry{Path: filepath.Join(dir, entry.Name()), Name: entry.Name(), IsDir: entry.IsDir(), Hidden: hidden})
	}
	sort.SliceStable(result, func(i, j int) bool {
		a, b := result[i], result[j]
		if a.IsDir != b.IsDir {
			return a.IsDir
		}
		return NaturalLess(a.Name, b.Name)
	})
	return result, nil
}
func (s *Service) CreateEntry(ctx context.Context, parent, name string, isDir bool) (Entry, error) {
	if err := platform.ValidateName(name); err != nil {
		return Entry{}, err
	}
	if !isDir && !MarkdownFile(name) {
		return Entry{}, errs.New("INVALID_PATH", "文档名称必须以 .md 或 .markdown 结尾。", nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	dir, err := s.checked(parent, false)
	if err != nil {
		return Entry{}, err
	}
	target := filepath.Join(dir, name)
	if err = ctx.Err(); err != nil {
		return Entry{}, err
	}
	if isDir {
		err = os.Mkdir(target, 0755)
	} else {
		var file *os.File
		file, err = os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if err == nil {
			err = file.Close()
		}
	}
	if errors.Is(err, os.ErrExist) {
		return Entry{}, errs.New("ALREADY_EXISTS", "同名文件或目录已存在。", nil)
	}
	if err != nil {
		return Entry{}, errs.Wrap(err, "SAVE_FAILED", "无法新建，请检查名称与权限。")
	}
	return Entry{Path: target, Name: name, IsDir: isDir, Hidden: strings.HasPrefix(name, ".")}, nil
}
func (s *Service) RenameEntry(ctx context.Context, path, name string) (Entry, error) {
	if err := platform.ValidateName(name); err != nil {
		return Entry{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	source, err := s.checked(path, true)
	if err != nil {
		return Entry{}, err
	}
	info, err := os.Stat(source)
	if err != nil {
		return Entry{}, errs.Wrap(err, "READ_FAILED", "原文件不可用。")
	}
	if !info.IsDir() && !MarkdownFile(name) {
		return Entry{}, errs.New("INVALID_PATH", "文档名称必须以 .md 或 .markdown 结尾。", nil)
	}
	target := filepath.Join(filepath.Dir(source), name)
	if source == target {
		return Entry{Path: source, Name: name, IsDir: info.IsDir(), Hidden: strings.HasPrefix(name, ".") || platform.Hidden(info)}, nil
	}
	if _, err = os.Lstat(target); err == nil {
		return Entry{}, errs.New("ALREADY_EXISTS", "同名文件或目录已存在。", nil)
	} else if !os.IsNotExist(err) {
		return Entry{}, errs.Wrap(err, "READ_FAILED", "无法检查目标路径。")
	}
	if err = ctx.Err(); err != nil {
		return Entry{}, err
	}
	// Windows MoveFileEx without REPLACE_EXISTING never clobbers a raced-in target.
	if err = platform.RenameEntry(source, target); err != nil {
		return Entry{}, errs.Wrap(err, "SAVE_FAILED", "重命名失败，原内容仍保留。")
	}
	return Entry{Path: target, Name: name, IsDir: info.IsDir(), Hidden: strings.HasPrefix(name, ".") || platform.Hidden(info)}, nil
}
func (s *Service) TrashEntry(ctx context.Context, path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	target, err := s.checked(path, true)
	if err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	return platform.Trash(target)
}
func (s *Service) RevealInExplorer(path string) error {
	target, err := platform.Canonical(path)
	if err != nil {
		return err
	}
	if _, err = os.Stat(target); err != nil {
		return errs.Wrap(err, "NOT_FOUND", "该路径已不存在。")
	}
	return platform.Reveal(target)
}

// NaturalLess compares digit runs by magnitude without integer overflow.
func NaturalLess(a, b string) bool {
	left, right := strings.ToLower(a), strings.ToLower(b)
	for i, j := 0, 0; i < len(left) && j < len(right); {
		if left[i] >= '0' && left[i] <= '9' && right[j] >= '0' && right[j] <= '9' {
			ie, je := i, j
			for ie < len(left) && left[ie] >= '0' && left[ie] <= '9' {
				ie++
			}
			for je < len(right) && right[je] >= '0' && right[je] <= '9' {
				je++
			}
			x, y := strings.TrimLeft(left[i:ie], "0"), strings.TrimLeft(right[j:je], "0")
			if len(x) != len(y) {
				return len(x) < len(y)
			}
			if x != y {
				return x < y
			}
			if ie-i != je-j {
				return ie-i < je-j
			}
			i, j = ie, je
		} else {
			if left[i] != right[j] {
				return left[i] < right[j]
			}
			i++
			j++
		}
	}
	if len(left) != len(right) {
		return len(left) < len(right)
	}
	return a < b
}
