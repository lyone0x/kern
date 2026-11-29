package watcher

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"runtime/debug"
	"slices"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/workspace"
)

const maxWatches = 8192

type attributeWatch struct {
	close func()
	done  <-chan struct{}
}

type scanRequest struct {
	ctx          context.Context
	generation   uint64
	roots, files []string
	showHidden   bool
}
type scanResult struct {
	generation uint64
	paths      map[string]string
	err        error
}

// One scan worker, one queued replacement. Configuration and native events stay
// responsive while discovering a large directory tree; stale scans never apply.
func (w *Watcher) scheduleScan(done chan error) {
	if done != nil {
		w.waiters = append(w.waiters, done)
	}
	if w.scanCancel != nil {
		w.scanCancel()
	}
	w.generation++
	w.scanning = true
	ctx, cancel := context.WithCancel(w.ctx)
	w.scanCancel = cancel
	files := make([]string, 0, len(w.files))
	for _, path := range w.files {
		files = append(files, path)
	}
	for _, images := range w.assets {
		for _, path := range images {
			files = append(files, path)
		}
	}
	request := scanRequest{ctx: ctx, generation: w.generation, roots: slices.Clone(w.roots), files: files, showHidden: w.showHidden}
	select {
	case <-w.scans:
	default:
	}
	w.scans <- request
}
func (w *Watcher) discover() {
	defer close(w.scanDone)
	defer func() {
		if failure := recover(); failure != nil {
			slog.Error("watch discovery stopped", "error", failure, "stack", string(debug.Stack()))
			w.cancel()
		}
	}()
	for {
		select {
		case <-w.ctx.Done():
			return
		case request := <-w.scans:
			paths, err := watchDirectories(request)
			select {
			case w.scanned <- scanResult{request.generation, paths, err}:
			case <-w.ctx.Done():
				return
			}
		}
	}
}
func watchDirectories(request scanRequest) (map[string]string, error) {
	wanted := map[string]string{}
	add := func(path string) error {
		if path != "" {
			if len(wanted) >= maxWatches && wanted[platform.Key(path)] == "" {
				return errs.New("RESOURCE_LIMIT", "目录过多，部分监听未启用；请固定更具体的目录。", maxWatches)
			}
			wanted[platform.Key(path)] = path
		}
		return nil
	}
	var problems []error
	// Explicit files have priority even when discovery has reached its limit.
	for _, path := range request.files {
		if err := add(nearestDirectory(filepath.Dir(path))); err != nil {
			problems = append(problems, err)
			break
		}
	}
	for _, root := range request.roots {
		if err := request.ctx.Err(); err != nil {
			return wanted, err
		}
		if err := add(nearestDirectory(filepath.Dir(root))); err != nil {
			problems = append(problems, err)
			break
		}
		if err := add(root); err != nil {
			problems = append(problems, err)
			break
		}
		err := workspace.WalkDirectory(request.ctx, root, root, request.showHidden, 0, func(name string, entry fs.DirEntry) error {
			if !entry.IsDir() {
				return nil
			}
			return add(filepath.Join(root, filepath.FromSlash(name)))
		})
		if err != nil && !os.IsNotExist(err) {
			problems = append(problems, err)
		}
	}
	return wanted, errors.Join(problems...)
}
func (w *Watcher) applyWatches(wanted map[string]string) error {
	var problems []error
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
	// Attribute handles are root-scoped, not one extra handle per subdirectory.
	desired := map[string]bool{}
	for _, root := range w.roots {
		desired[root] = true
	}
	for root, watch := range w.attributes {
		stopped := false
		select {
		case <-watch.done:
			stopped = true
		default:
		}
		if !desired[root] || stopped {
			watch.close()
			delete(w.attributes, root)
		}
	}
	for root := range desired {
		if w.attributes[root] != nil {
			continue
		}
		watch, err := watchAttributes(w.ctx, root, func(path string) {
			select {
			case w.attributeEvents <- path:
			default:
				w.attributeOverflow.Store(true)
			}
		}, func(err error) {
			select {
			case w.attributeErrors <- err:
			default:
				slog.Error("attribute watch failed", "error", err)
			}
		})
		if err != nil {
			if !os.IsNotExist(err) {
				problems = append(problems, err)
			}
		} else {
			w.attributes[root] = watch
		}
	}
	return errors.Join(problems...)
}
