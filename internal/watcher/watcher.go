// Package watcher observes workspace directories and explicitly opened files.
// It owns fsnotify lifetimes, event coalescing and suppression of our own writes.
package watcher

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/workspace"
)

const Debounce = 200 * time.Millisecond
const SelfWriteTTL = 1500 * time.Millisecond

type FileChange struct {
	Path       string `json:"path"`
	NewVersion string `json:"newVersion"`
	Deleted    bool   `json:"deleted"`
}
type TreeChange struct {
	RootPath    string   `json:"rootPath"`
	ChangedDirs []string `json:"changedDirs"`
}
type Callbacks struct {
	File  func(FileChange)
	Tree  func(TreeChange)
	Error func(error)
}
type update struct {
	ctx          context.Context
	roots, files []string
	setRoots     bool
	done         chan error
}
type ownWrite struct {
	version string
	until   time.Time
}

type Watcher struct {
	fs        *fsnotify.Watcher
	callbacks Callbacks
	updates   chan update
	ctx       context.Context
	cancel    context.CancelFunc
	done      chan struct{}
	// The fields below are owned by the run goroutine, except writes (writeMu).
	roots       []string
	files       map[string]string
	watched     map[string]string
	pending     map[string]time.Time
	reconcileAt time.Time
	writeMu     sync.Mutex
	writes      map[string]ownWrite
}

func New(callbacks Callbacks) (*Watcher, error) {
	native, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	w := &Watcher{fs: native, callbacks: callbacks, updates: make(chan update), ctx: ctx, cancel: cancel, done: make(chan struct{}), files: map[string]string{}, watched: map[string]string{}, pending: map[string]time.Time{}, writes: map[string]ownWrite{}}
	go w.run()
	return w, nil
}
func (w *Watcher) Close() error { w.cancel(); <-w.done; return nil }
func (w *Watcher) SetRoots(ctx context.Context, paths []string) error {
	return w.configure(update{ctx: ctx, roots: append([]string{}, paths...), setRoots: true, done: make(chan error, 1)})
}
func (w *Watcher) SetFiles(ctx context.Context, paths []string) error {
	return w.configure(update{ctx: ctx, files: append([]string{}, paths...), done: make(chan error, 1)})
}
func (w *Watcher) configure(u update) error {
	select {
	case w.updates <- u:
	case <-u.ctx.Done():
		return u.ctx.Err()
	case <-w.ctx.Done():
		return w.ctx.Err()
	}
	select {
	case err := <-u.done:
		return err
	case <-u.ctx.Done():
		return u.ctx.Err()
	case <-w.ctx.Done():
		return w.ctx.Err()
	}
}

// MarkWrite must be called before the atomic replacement, using its encoded bytes' hash.
func (w *Watcher) MarkWrite(path, version string) {
	w.writeMu.Lock()
	defer w.writeMu.Unlock()
	w.writes[platform.Key(path)] = ownWrite{version, time.Now().Add(SelfWriteTTL)}
}
func (w *Watcher) selfWritten(path, version string, now time.Time) bool {
	w.writeMu.Lock()
	defer w.writeMu.Unlock()
	for key, value := range w.writes {
		if now.After(value.until) {
			delete(w.writes, key)
		}
	}
	write, ok := w.writes[platform.Key(path)]
	return ok && version != "" && write.version == version
}
func (w *Watcher) run() {
	defer close(w.done)
	defer w.cancel()
	defer w.fs.Close()
	defer func() {
		if failure := recover(); failure != nil {
			slog.Error("file watcher stopped", "error", failure, "stack", string(debug.Stack()))
		}
	}()
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-w.ctx.Done():
			return
		case u := <-w.updates:
			if err := u.ctx.Err(); err != nil {
				u.done <- err
				continue
			}
			if u.setRoots {
				w.roots = u.roots
			} else {
				w.files = map[string]string{}
				for _, path := range u.files {
					w.files[platform.Key(path)] = path
				}
			}
			u.done <- w.reconcile(u.ctx)
		case event, ok := <-w.fs.Events:
			if !ok {
				return
			}
			if event.Op&(fsnotify.Create|fsnotify.Write|fsnotify.Remove|fsnotify.Rename|fsnotify.Chmod) == 0 {
				continue
			}
			path := filepath.Clean(event.Name)
			if strings.HasPrefix(filepath.Base(path), ".kern.tmp.") || !w.relevant(path) {
				continue
			}
			now := time.Now()
			if _, exists := w.pending[path]; !exists {
				w.pending[path] = now.Add(Debounce)
			}
			// A removed directory invalidates all open descendants too.
			if event.Op&(fsnotify.Remove|fsnotify.Rename) != 0 {
				for _, file := range w.files {
					if platform.Within(file, path) {
						if _, exists := w.pending[file]; !exists {
							w.pending[file] = now.Add(Debounce)
						}
					}
				}
			}
			_, wasDirectory := w.watched[platform.Key(path)]
			info, statErr := os.Stat(path)
			isDirectory := statErr == nil && info.IsDir()
			if isDirectory && event.Op&fsnotify.Create != 0 {
				for _, file := range w.files {
					if platform.Within(file, path) {
						w.pending[file] = now.Add(Debounce)
					}
				}
			}
			if (wasDirectory || isDirectory) && event.Op&(fsnotify.Create|fsnotify.Remove|fsnotify.Rename) != 0 && w.reconcileAt.IsZero() {
				w.reconcileAt = now.Add(Debounce)
			}
		case err, ok := <-w.fs.Errors:
			if ok {
				w.report(err)
			}
		case now := <-ticker.C:
			if !w.reconcileAt.IsZero() && !now.Before(w.reconcileAt) {
				w.reconcileAt = time.Time{}
				w.report(w.reconcile(w.ctx))
			}
			w.flush(now)
		}
	}
}
func (w *Watcher) report(err error) {
	if err != nil && w.callbacks.Error != nil {
		w.callbacks.Error(err)
	}
}
func (w *Watcher) relevant(path string) bool {
	if _, ok := w.files[platform.Key(path)]; ok {
		return true
	}
	for _, root := range w.roots {
		if platform.Within(root, path) {
			return true
		} // root itself or a deleted parent
		if !platform.Within(path, root) {
			continue
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			continue
		}
		ignored := false
		for _, part := range strings.Split(rel, string(filepath.Separator)) {
			if workspace.IgnoredDir(part) {
				ignored = true
				break
			}
		}
		if !ignored {
			return true
		}
	}
	return false
}
func nearestDirectory(path string) string {
	for {
		if info, err := os.Stat(path); err == nil && info.IsDir() {
			return path
		}
		parent := filepath.Dir(path)
		if parent == path {
			return ""
		}
		path = parent
	}
}
func (w *Watcher) reconcile(ctx context.Context) error {
	wanted := map[string]string{}
	add := func(path string) {
		if path != "" {
			wanted[platform.Key(path)] = path
		}
	}
	var problems []error
	for _, root := range w.roots {
		add(nearestDirectory(filepath.Dir(root))) // observe removed/recreated roots
		err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := w.ctx.Err(); err != nil {
				return err
			}
			if walkErr != nil {
				if os.IsNotExist(walkErr) {
					return nil
				}
				return walkErr
			}
			if entry.Type()&os.ModeSymlink != 0 {
				if entry.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if !entry.IsDir() {
				return nil
			}
			if path != root && workspace.IgnoredDir(entry.Name()) {
				return filepath.SkipDir
			}
			add(path)
			return nil
		})
		if err != nil {
			problems = append(problems, err)
		}
	}
	for _, path := range w.files {
		add(nearestDirectory(filepath.Dir(path)))
	}
	for key, path := range w.watched {
		if _, keep := wanted[key]; !keep {
			_ = w.fs.Remove(path)
			delete(w.watched, key)
		}
	}
	actual := map[string]bool{}
	for _, path := range w.fs.WatchList() {
		actual[platform.Key(path)] = true
	}
	for key, path := range wanted {
		if actual[key] {
			continue
		}
		if err := w.fs.Add(path); err != nil {
			if !os.IsNotExist(err) {
				problems = append(problems, err)
			}
			delete(w.watched, key)
		} else {
			w.watched[key] = path
		}
	}
	return errors.Join(problems...)
}
func hashFile(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", nil
	}
	hash := sha256.New()
	if _, err = io.Copy(hash, file); err != nil {
		return "", err
	}
	return fmt.Sprintf("sha256:%x", hash.Sum(nil)), nil
}
func (w *Watcher) flush(now time.Time) {
	trees := map[string]map[string]bool{}
	for path, due := range w.pending {
		if now.Before(due) {
			continue
		}
		delete(w.pending, path)
		if !w.relevant(path) {
			continue
		}
		_, opened := w.files[platform.Key(path)]
		version := ""
		var err error
		if workspace.MarkdownFile(path) || opened {
			version, err = hashFile(path)
		}
		own := w.selfWritten(path, version, now)
		if own {
			continue
		}
		if opened && w.callbacks.File != nil {
			w.callbacks.File(FileChange{path, version, os.IsNotExist(err)})
		}
		// Tree notifications carry directories only; the view fetches their shallow children.
		for _, root := range w.roots {
			if !platform.Within(path, root) && !platform.Within(root, path) {
				continue
			}
			if trees[root] == nil {
				trees[root] = map[string]bool{}
			}
			dir := filepath.Dir(path)
			if !platform.Within(dir, root) {
				dir = root
			}
			trees[root][dir] = true
		}
	}
	for root, dirs := range trees {
		changed := make([]string, 0, len(dirs))
		for dir := range dirs {
			changed = append(changed, dir)
		}
		if w.callbacks.Tree != nil {
			w.callbacks.Tree(TreeChange{root, changed})
		}
	}
	// Expire registrations even during long idle periods.
	w.selfWritten("", "", now)
}
