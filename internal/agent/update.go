package agent

import (
	"context"
	"sync"

	"github.com/lyone0x/kern/internal/errs"
)

// ReserveUpdate seals the shared request/commit boundary without changing the
// user's persisted pause preference. The UI can still save its drafts normally.
func (s *Session) ReserveUpdate(ctx context.Context) (func(), error) {
	s.publication.Lock()
	defer s.publication.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := ctx.Err(); e != nil {
		return nil, e
	}
	if s.updating || len(s.calls) > 0 {
		return nil, errs.New("UPDATE_BUSY", "请等待当前 Agent 调用结束后再更新。", nil)
	}
	if e := s.loadTasks(); e != nil {
		return nil, e
	}
	for _, p := range s.patches {
		if p.loadError != nil {
			return nil, p.loadError
		}
	}
	if _, e := s.History.List(); e != nil {
		return nil, e
	}
	if e := s.saveState(ctx, s.tasks, s.paused, s.patches); e != nil {
		return nil, e
	}
	s.updating = true
	var once sync.Once
	return func() { once.Do(func() { s.mu.Lock(); s.updating = false; s.mu.Unlock() }) }, nil
}
