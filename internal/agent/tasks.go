package agent

import (
	"context"
	"encoding/hex"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/lyone0x/kern/internal/errs"
)

// Tasks describe intent across many requests. They confer no file authority.
type Task struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Status   string    `json:"status"`
	Paused   bool      `json:"paused"`
	Archived bool      `json:"archived"`
	Created  time.Time `json:"created"`
	Updated  time.Time `json:"updated"`
}
type callKey struct{}
type execution struct {
	record Record
	result *Record
}

func validTaskID(id string) bool {
	if len(id) != 32 {
		return false
	}
	_, e := hex.DecodeString(id)
	return e == nil
}
func taskName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || !utf8.ValidString(name) || utf8.RuneCountInString(name) > 100 || strings.ContainsFunc(name, unicode.IsControl) {
		return "", errs.New("INVALID_ARGUMENT", "任务名称须为1–100个字符，不能包含控制字符。", nil)
	}
	return name, nil
}

func (s *Session) CreateTask(ctx context.Context, name string) (Task, error) {
	name, e := taskName(name)
	if e != nil {
		return Task{}, e
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if e = s.loadTasks(); e != nil {
		return Task{}, e
	}
	if s.updating {
		return Task{}, errs.New("UPDATE_BUSY", "Kern 正在准备更新，请稍后重试。", nil)
	}
	tasks := slices.Clone(s.tasks)
	if len(tasks) >= 200 {
		// Reclaim one finished/archived task when at the total ceiling. Ending a
		// task must actually make the full-state error recoverable.
		candidate := -1
		for i, t := range tasks {
			pinned := false
			for _, p := range s.patches {
				if p.Record.TaskID == t.ID {
					pinned = true
					break
				}
			}
			if (t.Status == "completed" || t.Archived) && !pinned && (candidate < 0 || t.Updated.Before(tasks[candidate].Updated)) {
				candidate = i
			}
		}
		if candidate < 0 {
			return Task{}, errs.New("TASKS_FULL", "任务记录已满，请先处理或归档已有任务。", nil)
		}
		tasks = slices.Delete(tasks, candidate, candidate+1)
	}
	now := time.Now().UTC()
	t := Task{ID: NewID(), Name: name, Status: "waiting", Created: now, Updated: now}
	tasks = append(tasks, t)
	if e = s.saveTasks(ctx, tasks); e != nil {
		return Task{}, e
	}
	return t, nil
}
func (s *Session) changeTask(ctx context.Context, id, name string, end bool) (Task, error) {
	if !validTaskID(id) {
		return Task{}, errs.New("INVALID_ARGUMENT", "请提供有效任务ID。", nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.loadTasks(); e != nil {
		return Task{}, e
	}
	if s.updating {
		return Task{}, errs.New("UPDATE_BUSY", "Kern 正在准备更新，请稍后重试。", nil)
	}
	tasks := slices.Clone(s.tasks)
	i := slices.IndexFunc(tasks, func(t Task) bool { return t.ID == id })
	if i < 0 {
		return Task{}, errs.New("NOT_FOUND", "任务不存在。", nil)
	}
	if end {
		for _, c := range s.calls {
			if c.record.TaskID == id {
				return Task{}, errs.New("TASK_BUSY", "任务仍有执行中的调用，请等待结束。", nil)
			}
		}
		tasks[i].Status = "completed"
	} else {
		tasks[i].Name = name
	}
	tasks[i].Updated = time.Now().UTC()
	if e := s.saveTasks(ctx, tasks); e != nil {
		return Task{}, e
	}
	return tasks[i], nil
}
func (s *Session) RenameTask(ctx context.Context, id, name string) (Task, error) {
	name, e := taskName(name)
	if e != nil {
		return Task{}, e
	}
	return s.changeTask(ctx, id, name, false)
}
func (s *Session) EndTask(ctx context.Context, id string) (Task, error) {
	return s.changeTask(ctx, id, "", true)
}
func (s *Session) Notify() { s.signal(Record{}) }

func (s *Session) Tasks() ([]Task, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.loadTasks(); e != nil {
		return nil, e
	}
	return slices.Clone(s.tasks), nil
}

func (s *Session) BeginCall(ctx context.Context, taskID, action string) (context.Context, error) {
	if e := ctx.Err(); e != nil {
		return ctx, e
	}
	s.mu.Lock()
	if e := s.loadTasks(); e != nil {
		s.mu.Unlock()
		return ctx, e
	}
	if s.updating {
		s.mu.Unlock()
		return ctx, errs.New("UPDATE_BUSY", "Kern 正在准备更新，请稍后重试。", nil)
	}
	if len(s.calls) >= 64 {
		s.mu.Unlock()
		return ctx, errs.New("AGENT_BUSY", "同时调用过多，请稍后重试。", nil)
	}
	if taskID != "" {
		i := slices.IndexFunc(s.tasks, func(t Task) bool { return t.ID == taskID })
		if i < 0 {
			s.mu.Unlock()
			return ctx, errs.New("NOT_FOUND", "任务不存在，请先创建任务。", nil)
		}
		if s.tasks[i].Status == "completed" {
			s.mu.Unlock()
			return ctx, errs.New("TASK_COMPLETED", "任务已结束，请为新目标创建任务。", nil)
		}
		tasks := slices.Clone(s.tasks)
		tasks[i].Status = "waiting"
		tasks[i].Archived = false
		tasks[i].Updated = time.Now().UTC()
		if e := s.saveTasks(ctx, tasks); e != nil {
			s.mu.Unlock()
			return ctx, e
		}
	}
	r := Record{ID: NewID(), TaskID: taskID, Action: action, Time: time.Now().UTC(), Status: "running"}
	r.CallID = r.ID
	s.History.startCall(r.ID)
	if e := s.History.Append(ctx, r); e != nil {
		s.History.endCall(r.ID)
		s.mu.Unlock()
		return ctx, e
	}
	call := &execution{record: r}
	s.calls[r.ID] = call
	s.mu.Unlock()
	s.signal(r)
	return context.WithValue(ctx, callKey{}, call), nil
}

// Bind an operation to its request without changing the authorization/commit path.
func RecordContext(ctx context.Context, r Record) Record {
	if c, ok := ctx.Value(callKey{}).(*execution); ok {
		r.ID = c.record.ID
		r.TaskID = c.record.TaskID
		r.CallID = c.record.ID
		r.Time = c.record.Time
	}
	return r
}
func (s *Session) RecordCall(ctx context.Context, r Record) {
	if c, ok := ctx.Value(callKey{}).(*execution); ok {
		s.mu.Lock()
		c.result = &r
		s.mu.Unlock()
	}
}
func (s *Session) EndCall(ctx context.Context, callErr error) error {
	c, ok := ctx.Value(callKey{}).(*execution)
	if !ok {
		return nil
	}
	s.mu.Lock()
	r := c.record
	hasResult := c.result != nil
	if hasResult {
		r = *c.result
	}
	s.mu.Unlock()
	if !hasResult {
		r.Status = "observed"
	}
	// A read/open can fail after identifying its document. Keep durable write
	// outcomes intact, but never report a failed observation as successful.
	if r.Status == "observed" && callErr != nil {
		r.Status = "failed"
		if errors.Is(callErr, context.Canceled) || errors.Is(callErr, context.DeadlineExceeded) {
			r.Status = "cancelled"
		}
	}
	if r.Status == "failed" {
		if ctx.Err() != nil {
			r.Status = "cancelled"
		}
		var app *errs.AppError
		if errors.As(callErr, &app) {
			r.ErrorCode = app.Code
		}
	}
	if r.Status == "cancelled" {
		r.ErrorCode = "CANCELLED"
	}
	var err error
	// Mutations are already durably audited, or remain in the staged proposal map.
	if r.Status != "applied" && r.Status != "staged" && r.Status != "prepared" {
		err = s.History.Append(context.WithoutCancel(ctx), r)
	}
	s.History.endCall(c.record.ID)
	s.mu.Lock()
	delete(s.calls, c.record.ID)
	s.mu.Unlock()
	s.signal(r)
	return err
}
func (s *Session) ObserveContext(ctx context.Context, action, path, section, version string) Record {
	r := RecordContext(ctx, Record{ID: NewID(), Time: time.Now().UTC(), Action: action, Path: path, Section: section, After: version, Status: "observed"})
	if _, ok := ctx.Value(callKey{}).(*execution); ok {
		s.RecordCall(ctx, r)
	} else {
		s.mu.Lock()
		s.remember(r)
		s.mu.Unlock()
		s.signal(r)
	}
	return r
}
