package main

import (
	"path/filepath"
	"strings"
	"sync"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/workspace"
)

// This is an explicit user launch, not an agent permission grant. Resolve relative
// names in the launching process, never relative to the primary desktop's cwd.
func launchPaths(args []string, allowRelative bool) ([]string, error) {
	if len(args) > 128 {
		return nil, errs.New("INVALID_ARGUMENT", "一次最多打开 128 篇文档。", nil)
	}
	paths := make([]string, 0, len(args))
	for _, name := range args {
		if (!allowRelative && !filepath.IsAbs(name)) || !workspace.MarkdownFile(name) || strings.HasPrefix(filepath.ToSlash(name), "//") {
			return nil, errs.New("INVALID_PATH", "请选择本机 Markdown 文件。", nil)
		}
		p, err := platform.Canonical(name)
		if err != nil {
			return nil, err
		}
		if !workspace.MarkdownFile(p) || strings.HasPrefix(filepath.ToSlash(p), "//") {
			return nil, errs.New("INVALID_PATH", "请选择本机 Markdown 文件。", nil)
		}
		paths = append(paths, p)
	}
	return paths, nil
}

// The Wails event is only a wake-up signal. The ordered batch remains in the
// host until the frontend acknowledges opening it, even across session restore.
type OpenBatch struct {
	ID    uint32   `json:"id"`
	Paths []string `json:"paths"`
	Line  int      `json:"line,omitempty"`
}
type openInbox struct {
	mu      sync.Mutex
	serial  uint32
	pending []OpenBatch
	closing bool
}

func (q *openInbox) enqueue(paths []string) error { return q.enqueueAt(paths, 0) }
func (q *openInbox) enqueueAt(paths []string, line int) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.closing {
		return errs.New("DESKTOP_CLOSING", "窗口正在关闭，请稍后重新打开文件。", nil)
	}
	if len(q.pending) >= 32 {
		return errs.New("DESKTOP_BUSY", "等待打开的文件过多，请稍后重试。", nil)
	}
	q.serial++
	if q.serial == 0 {
		q.serial++
	}
	q.pending = append(q.pending, OpenBatch{q.serial, paths, line})
	return nil
}
func (q *openInbox) next(ack uint32) OpenBatch {
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.pending) > 0 && q.pending[0].ID == ack {
		q.pending[0] = OpenBatch{}
		q.pending = q.pending[1:]
	}
	if len(q.pending) == 0 {
		return OpenBatch{}
	}
	return q.pending[0]
}
func (q *openInbox) beginClose() error {
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.pending) > 0 {
		return errs.New("DESKTOP_BUSY", "还有文件等待打开，请稍后关闭窗口。", nil)
	}
	q.closing = true
	return nil
}
func (q *openInbox) cancelClose() { q.mu.Lock(); q.closing = false; q.mu.Unlock() }
func (s *WindowService) activate(args []string) error {
	paths, err := launchPaths(args, false)
	if err != nil {
		return err
	}
	if err = s.opens.enqueue(paths); err != nil {
		return err
	}
	s.app.Event.Emit("app:open_files", map[string]any{"paths": paths})
	return nil
}
func (s *WindowService) NextOpenFiles(ack uint32) OpenBatch {
	batch := s.opens.next(ack)
	if batch.ID != 0 {
		s.window.UnMinimise()
		if !s.window.IsVisible() {
			s.window.Show()
		}
		s.window.Focus()
	}
	return batch
}
