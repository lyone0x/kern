package agent

import (
	"context"
	"slices"
	"time"

	"github.com/lyone0x/kern/internal/errs"
)

// Pause shares only the brief publication boundary with writers, not their
// preparation lane or the UI probe. Once it returns, later commits are rejected.
func (s *Session) SetPaused(ctx context.Context, paused bool) error {
	s.publication.Lock()
	s.mu.Lock()
	e := s.loadTasks()
	if e == nil {
		e = s.saveState(ctx, s.tasks, paused, s.patches)
	}
	s.mu.Unlock()
	s.publication.Unlock()
	if e == nil {
		s.Notify()
	}
	return e
}
func (s *Session) SetTaskPaused(ctx context.Context, id string, paused bool) error {
	s.publication.Lock()
	s.mu.Lock()
	e := func() error {
		if e := ctx.Err(); e != nil {
			return e
		}
		if e := s.loadTasks(); e != nil {
			return e
		}
		i := slices.IndexFunc(s.tasks, func(t Task) bool { return t.ID == id })
		if i < 0 {
			return errs.New("NOT_FOUND", "任务不存在。", nil)
		}
		tasks := slices.Clone(s.tasks)
		tasks[i].Paused = paused
		tasks[i].Updated = time.Now().UTC()
		return s.saveTasks(ctx, tasks)
	}()
	s.mu.Unlock()
	s.publication.Unlock()
	if e == nil {
		s.Notify()
	}
	return e
}
func (s *Session) CheckWrite(ctx context.Context) error {
	if e := ctx.Err(); e != nil {
		return e
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.loadTasks(); e != nil {
		return e
	}
	if s.updating {
		return errs.New("UPDATE_BUSY", "Kern 正在准备更新，请稍后重试。", nil)
	}
	if s.paused {
		return errs.New("AGENT_PAUSED", "全部 Agent 写入已暂停，读取和检索仍可继续。", nil)
	}
	if c, ok := ctx.Value(callKey{}).(*execution); ok && c.record.TaskID != "" {
		i := slices.IndexFunc(s.tasks, func(t Task) bool { return t.ID == c.record.TaskID })
		if i < 0 {
			return errs.New("NOT_FOUND", "任务不存在。", nil)
		}
		if s.tasks[i].Paused {
			return errs.New("TASK_PAUSED", "此任务写入已暂停，读取和检索仍可继续。", map[string]string{"taskId": c.record.TaskID})
		}
	}
	return nil
}

// Only the final rename/link or staging insertion runs here. Never hold the
// publication gate while waiting for the editor, reading files or retry delays.
func (s *Session) CommitWrite(ctx context.Context, publish func() error) error {
	s.publication.Lock()
	defer s.publication.Unlock()
	if e := s.CheckWrite(ctx); e != nil {
		return e
	}
	return publish()
}
