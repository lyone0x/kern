// Package watcher observes workspace directories and explicitly opened files.
// It owns fsnotify lifetimes, event coalescing and suppression of our own writes.
package watcher

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/lyone0x/kern/internal/platform"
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
	File   func(FileChange)
	Assets func([]string)
	Tree   func(TreeChange)
	Error  func(error)
}
type update struct {
	ctx          context.Context
	roots, files []string
	setRoots     bool
	showHidden   *bool
	asset        *loadedAsset
	done         chan error
}
type loadedAsset struct{ doc, path string }
type ownWrite struct {
	version string
	until   time.Time
}

type Watcher struct {
	fs                *fsnotify.Watcher
	callbacks         Callbacks
	updates           chan update
	ctx               context.Context
	cancel            context.CancelFunc
	done              chan struct{}
	scans             chan scanRequest
	scanned           chan scanResult
	scanDone          chan struct{}
	attributeEvents   chan string
	attributeErrors   chan error
	attributeOverflow atomic.Bool
	// The fields below are owned by the run goroutine, except writes (writeMu).
	showHidden  bool
	generation  uint64
	scanCancel  context.CancelFunc
	waiters     []chan error
	scanning    bool
	attributes  map[string]*attributeWatch
	roots       []string
	files       map[string]string
	assets      map[string]map[string]string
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
	w.assets = map[string]map[string]string{}
	w.scans = make(chan scanRequest, 1)
	w.scanned = make(chan scanResult, 1)
	w.scanDone = make(chan struct{})
	w.attributes = map[string]*attributeWatch{}
	w.attributeEvents = make(chan string, 256)
	w.attributeErrors = make(chan error, 16)
	go w.discover()
	go w.run()
	return w, nil
}
func (w *Watcher) Close() error { w.cancel(); <-w.done; return nil }
func (w *Watcher) SetShowHidden(ctx context.Context, show bool) error {
	return w.configure(update{ctx: ctx, showHidden: &show, done: make(chan error, 1)})
}
func (w *Watcher) SetRoots(ctx context.Context, paths []string) error {
	return w.configure(update{ctx: ctx, roots: append([]string{}, paths...), setRoots: true, done: make(chan error, 1)})
}
func (w *Watcher) SetFiles(ctx context.Context, paths []string) error {
	return w.configure(update{ctx: ctx, files: append([]string{}, paths...), done: make(chan error, 1)})
}

// TrackAsset only receives paths verified by the asset service. It watches the
// exact loaded image's parent even when discovery hides that directory.
func (w *Watcher) TrackAsset(ctx context.Context, doc, path string) error {
	return w.configure(update{ctx: ctx, asset: &loadedAsset{doc, path}, done: make(chan error, 1)})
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
		w.cancel()
		<-w.scanDone
		for _, watch := range w.attributes {
			watch.close()
		}
	}()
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
			if u.asset != nil {
				u.done <- w.trackAsset(*u.asset)
				continue
			}
			changed := false
			if u.showHidden != nil {
				changed = w.showHidden != *u.showHidden
				w.showHidden = *u.showHidden
			} else if u.setRoots {
				changed = !slices.Equal(w.roots, u.roots)
				w.roots = u.roots
			} else {
				changed = len(w.files) != len(u.files)
				for _, path := range u.files {
					if w.files[platform.Key(path)] != path {
						changed = true
					}
				}
				w.files = map[string]string{}
				for _, path := range u.files {
					w.files[platform.Key(path)] = path
				}
				for doc := range w.assets {
					if _, keep := w.files[doc]; !keep {
						delete(w.assets, doc)
						changed = true
					}
				}
			}
			if changed {
				w.scheduleScan(u.done)
			} else if w.scanning {
				w.waiters = append(w.waiters, u.done)
			} else {
				u.done <- nil
			}
		case scan := <-w.scanned:
			if scan.generation != w.generation {
				continue
			}
			w.scanning = false
			// An image may have loaded while this directory scan was running.
			for _, images := range w.assets {
				for _, image := range images {
					parent := nearestDirectory(filepath.Dir(image))
					if parent != "" && len(scan.paths) < maxWatches {
						scan.paths[platform.Key(parent)] = parent
					}
				}
			}
			err := errors.Join(scan.err, w.applyWatches(scan.paths))
			w.report(err)
			for _, done := range w.waiters {
				done <- err
			}
			w.waiters = nil
		case path := <-w.attributeEvents:
			if w.relevant(path) {
				now := time.Now()
				if _, exists := w.pending[path]; !exists {
					w.pending[path] = now.Add(Debounce)
				}
				if w.reconcileAt.IsZero() {
					w.reconcileAt = now.Add(Debounce)
				}
			}
		case err := <-w.attributeErrors:
			w.report(err)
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
			if (wasDirectory || isDirectory) && event.Op&(fsnotify.Create|fsnotify.Remove|fsnotify.Rename|fsnotify.Chmod) != 0 && w.reconcileAt.IsZero() {
				w.reconcileAt = now.Add(Debounce)
			}
		case err, ok := <-w.fs.Errors:
			if ok {
				w.report(err)
			}
		case now := <-ticker.C:
			if w.attributeOverflow.Swap(false) {
				for _, root := range w.roots {
					w.pending[root] = now
				}
				w.reconcileAt = now
			}
			if !w.reconcileAt.IsZero() && !now.Before(w.reconcileAt) {
				w.reconcileAt = time.Time{}
				w.scheduleScan(nil)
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
	for _, images := range w.assets {
		for _, image := range images {
			if platform.Within(image, path) {
				return true
			}
		}
	}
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
		return true // A newly hidden/deleted child must invalidate its visible parent too.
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
	assets := map[string]bool{}
	for path, due := range w.pending {
		if now.Before(due) {
			continue
		}
		delete(w.pending, path)
		if !w.relevant(path) {
			continue
		}
		for doc, images := range w.assets {
			for _, image := range images {
				if platform.Within(image, path) {
					assets[doc] = true
					break
				}
			}
		}
		_, opened := w.files[platform.Key(path)]
		version := ""
		var err error
		if opened {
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
	if len(assets) > 0 && w.callbacks.Assets != nil {
		docs := make([]string, 0, len(assets))
		for doc := range assets {
			docs = append(docs, doc)
		}
		w.callbacks.Assets(docs)
	}
	// Expire registrations even during long idle periods.
	w.selfWritten("", "", now)
}
