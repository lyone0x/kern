// Package search provides a path-only index and bounded, cancellable text search.
package search

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"runtime/debug"
	"slices"
	"sort"
	"strings"
	"sync"

	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/workspace"
)

type File struct {
	Path     string `json:"path"`
	Name     string `json:"name"`
	RootPath string `json:"rootPath"`
}

type Index struct {
	mu            sync.RWMutex
	roots         []string
	files         []File
	extras        []string
	recent        []string
	visibleRecent []string
	showHidden    bool
	generation    uint64
	dirty         map[string]bool
	reset         bool
	ready         chan struct{}
	building      bool
	buildCancel   context.CancelFunc
	failure       error
	ctx           context.Context
	cancel        context.CancelFunc
	wake          chan struct{}
	done          chan struct{}
	changed       func()
}

func NewIndex(changed func()) *Index {
	ctx, cancel := context.WithCancel(context.Background())
	ready := make(chan struct{})
	close(ready)
	index := &Index{ctx: ctx, cancel: cancel, ready: ready, wake: make(chan struct{}, 1), done: make(chan struct{}), dirty: map[string]bool{}, changed: changed}
	go index.run()
	return index
}
func (i *Index) Close() { i.cancel(); <-i.done }
func (i *Index) SetRoots(paths []string) error {
	roots := make([]string, 0, len(paths))
	for _, path := range paths {
		canonical, err := platform.Canonical(path)
		if err != nil {
			return err
		}
		if !slices.Contains(roots, canonical) {
			roots = append(roots, canonical)
		}
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	if slices.Equal(i.roots, roots) {
		return nil
	}
	i.roots = roots
	i.reset = true
	i.generation++
	i.requestLocked()
	return nil
}
func (i *Index) SetShowHidden(show bool) {
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.showHidden == show {
		return
	}
	i.showHidden = show
	i.reset = true
	i.generation++
	i.requestLocked()
}
func (i *Index) SetRecent(paths []string) {
	i.mu.Lock()
	defer i.mu.Unlock()
	if slices.Equal(i.recent, paths) {
		return
	}
	i.recent = slices.Clone(paths)
	i.generation++
	i.requestLocked()
}
func (i *Index) SetExtras(paths []string) {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.extras = append([]string{}, paths...)
}
func (i *Index) Refresh(dirs []string) {
	i.mu.Lock()
	defer i.mu.Unlock()
	for _, dir := range dirs {
		for _, root := range i.roots {
			if platform.Within(dir, root) || platform.Within(root, dir) {
				i.dirty[dir] = true
				break
			}
		}
	}
	if len(i.dirty) > 0 {
		i.generation++
		i.requestLocked()
	}
}

// Saved only refreshes paths missing from the index; ordinary text edits do not
// trigger another directory walk because the index contains no document bodies.
func (i *Index) Saved(path string) {
	i.mu.RLock()
	position := sort.Search(len(i.files), func(n int) bool { return i.files[n].Path >= path })
	exists := position < len(i.files) && i.files[position].Path == path
	i.mu.RUnlock()
	if !exists {
		i.Refresh([]string{filepath.Dir(path)})
	}
}
func (i *Index) requestLocked() {
	if i.buildCancel != nil {
		i.buildCancel()
	}
	if !i.building {
		i.ready = make(chan struct{})
		i.building = true
	}
	select {
	case i.wake <- struct{}{}:
	default:
	}
}
func (i *Index) run() {
	defer close(i.done)
	defer func() {
		if failure := recover(); failure != nil {
			slog.Error("search index stopped", "error", failure, "stack", string(debug.Stack()))
			i.mu.Lock()
			i.failure = errors.New("文件索引无法更新，请重启应用。")
			if i.building {
				close(i.ready)
				i.building = false
			}
			i.mu.Unlock()
		}
	}()
	for {
		select {
		case <-i.ctx.Done():
			return
		case <-i.wake:
		}
		i.mu.Lock()
		if !i.building {
			i.mu.Unlock()
			continue
		}
		buildCtx, cancelBuild := context.WithCancel(i.ctx)
		i.buildCancel = cancelBuild
		roots := slices.Clone(i.roots)
		showHidden := i.showHidden
		recent := slices.Clone(i.recent)
		generation := i.generation
		reset := i.reset
		dirs := make([]string, 0, len(i.dirty))
		for dir := range i.dirty {
			dirs = append(dirs, dir)
		}
		old := i.files
		i.mu.Unlock()
		next := map[string]File{}
		if !reset {
			for _, file := range old {
				next[platform.Key(file.Path)] = file
			}
		}
		if reset {
			dirs = roots
		}
		// Coalesce overlapping subtree notifications so a checkout scans each subtree once.
		sort.Slice(dirs, func(a, b int) bool { return len(dirs[a]) < len(dirs[b]) })
		scanned := []string{}
		var failures []error
		for _, dir := range dirs {
			covered := false
			for _, parent := range scanned {
				if platform.Within(dir, parent) {
					covered = true
					break
				}
			}
			if covered {
				continue
			}
			scanned = append(scanned, dir)
			for key, file := range next {
				if platform.Within(file.Path, dir) {
					delete(next, key)
				}
			}
			for _, root := range roots {
				scope := dir
				if platform.Within(root, dir) {
					scope = root
				} else if !platform.Within(dir, root) {
					continue
				}
				if !workspace.VisiblePath(scope, []string{root}, showHidden) {
					continue
				}
				err := workspace.WalkDirectory(buildCtx, root, scope, showHidden, 0, func(name string, entry fs.DirEntry) error {
					path := filepath.Join(scope, filepath.FromSlash(name))
					if !entry.IsDir() && workspace.MarkdownFile(path) {
						next[platform.Key(path)] = File{path, entry.Name(), root}
					}
					return nil
				})
				if err != nil && !os.IsNotExist(err) {
					failures = append(failures, err)
				}
			}
		}
		visibleRecent := make([]string, 0, len(recent))
		for _, path := range recent {
			if buildCtx.Err() != nil {
				break
			}
			if workspace.VisiblePath(path, roots, showHidden) {
				visibleRecent = append(visibleRecent, path)
			}
		}
		cancelBuild()
		i.mu.Lock()
		i.buildCancel = nil
		if generation != i.generation {
			i.requestLocked()
			i.mu.Unlock()
			continue
		}
		files := make([]File, 0, len(next))
		for _, file := range next {
			files = append(files, file)
		}
		sort.Slice(files, func(a, b int) bool { return files[a].Path < files[b].Path })
		i.files = files
		i.visibleRecent = visibleRecent
		i.failure = errors.Join(failures...)
		i.reset = false
		clear(i.dirty)
		close(i.ready)
		i.building = false
		i.mu.Unlock()
		if i.changed != nil {
			i.changed()
		}
	}
}
func (i *Index) snapshot(ctx context.Context) ([]File, []string, error) {
	for {
		i.mu.RLock()
		ready := i.ready
		i.mu.RUnlock()
		select {
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		case <-i.ctx.Done():
			return nil, nil, i.ctx.Err()
		case <-ready:
		}
		i.mu.RLock()
		if ready != i.ready {
			i.mu.RUnlock()
			continue
		}
		files, extras, failure := i.files, slices.Concat(i.extras, i.visibleRecent), i.failure
		i.mu.RUnlock()
		return files, extras, failure
	}
}
func (i *Index) QuickOpen(ctx context.Context, query string) ([]File, error) {
	files, extras, err := i.snapshot(ctx)
	if err != nil {
		return nil, err
	}
	return RankFiles(ctx, files, extras, query)
}

// RankFiles applies the same Top-50 filename ranking to an already scoped inventory.
func RankFiles(ctx context.Context, files []File, extras []string, query string) ([]File, error) {
	query = strings.ToLower(strings.TrimSpace(query))
	type ranked struct {
		file  File
		score int
	}
	top := make([]ranked, 0, 51)
	seen := map[string]bool{}
	add := func(file File, boost int) {
		key := platform.Key(file.Path)
		if seen[key] {
			return
		}
		seen[key] = true
		score := matchScore(strings.ToLower(file.Name), query)
		if score < 0 {
			score = matchScore(strings.ToLower(filepath.ToSlash(file.Path)), query)
			if score >= 0 {
				score -= 100
			}
		}
		if score < 0 {
			return
		}
		score += boost
		position := sort.Search(len(top), func(n int) bool {
			return top[n].score < score || (top[n].score == score && top[n].file.Path > file.Path)
		})
		if position >= 50 {
			return
		}
		top = append(top, ranked{})
		copy(top[position+1:], top[position:])
		top[position] = ranked{file, score}
		if len(top) > 50 {
			top = top[:50]
		}
	}
	for n, path := range extras {
		add(File{Path: path, Name: filepath.Base(path)}, 50-min(n, 49))
	}
	for _, file := range files {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		add(file, 0)
	}
	result := make([]File, len(top))
	for n, item := range top {
		result[n] = item.file
	}
	return result, nil
}
func matchScore(text, query string) int {
	if query == "" {
		return 100
	}
	if text == query {
		return 1000
	}
	if strings.HasPrefix(text, query) {
		return 800
	}
	if index := strings.Index(text, query); index >= 0 {
		return 600 - min(index, 100)
	}
	at, gaps, last := 0, 0, -1
	needle := []rune(query)
	for pos, char := range []rune(text) {
		if char != needle[at] {
			continue
		}
		if last >= 0 {
			gaps += pos - last - 1
		}
		last = pos
		at++
		if at == len(needle) {
			return 300 - min(gaps, 150)
		}
	}
	return -1
}
