package agent

import (
	"context"
	"slices"
	"time"

	"github.com/lyone0x/kern/internal/errs"
)

// Protection metadata has its own short lock. History never calls into Session
// while holding its IO/serialization locks, so editor probes remain observable.
func (s *Session) protectHistory() {
	tasks, ids := map[string]bool{}, map[string]bool{}
	for _, t := range s.tasks {
		if t.Status != "completed" && !t.Archived {
			tasks[t.ID] = true
		}
	}
	for id, p := range s.patches {
		ids[id] = true
		if p.Record.TaskID != "" {
			tasks[p.Record.TaskID] = true
		}
	}
	s.History.protectionMu.Lock()
	s.History.protectedTasks, s.History.protectedIDs = tasks, ids
	s.History.protectionMu.Unlock()
}
func (h *History) protected(r Record) bool {
	h.protectionMu.RLock()
	defer h.protectionMu.RUnlock()
	return h.inflight[r.ID] || h.protectedIDs[r.ID] || (r.TaskID != "" && h.protectedTasks[r.TaskID])
}
func (h *History) startCall(id string) bool {
	h.protectionMu.Lock()
	defer h.protectionMu.Unlock()
	old := h.inflight[id]
	h.inflight[id] = true
	return !old
}
func (h *History) endCall(id string) {
	h.protectionMu.Lock()
	delete(h.inflight, id)
	h.protectionMu.Unlock()
}
func (h *History) bounded(records []Record) ([]Record, error) {
	records = slices.Clone(records)
	for len(records) > maxRecords {
		i := slices.IndexFunc(records, func(r Record) bool { return !h.protected(r) })
		if i < 0 {
			return nil, errs.New("HISTORY_FULL", "活动记录已满，请先处理建议、结束或归档已有任务。", nil)
		}
		records = slices.Delete(records, i, i+1)
	}
	return records, nil
}
func (s *Session) retainedTasks(tasks []Task) []Task {
	pinned := map[string]bool{}
	for _, p := range s.patches {
		pinned[p.Record.TaskID] = true
	}
	ended := []Task{}
	for _, t := range tasks {
		if t.Status == "completed" || t.Archived {
			ended = append(ended, t)
		}
	}
	slices.SortFunc(ended, func(a, b Task) int { return b.Updated.Compare(a.Updated) })
	keep := map[string]bool{}
	for _, t := range ended[:min(50, len(ended))] {
		keep[t.ID] = true
	}
	return slices.DeleteFunc(slices.Clone(tasks), func(t Task) bool { return (t.Status == "completed" || t.Archived) && !pinned[t.ID] && !keep[t.ID] })
}
func (s *Session) ArchiveTask(ctx context.Context, id string, archived bool) error {
	s.mu.Lock()
	if e := s.loadTasks(); e != nil {
		s.mu.Unlock()
		return e
	}
	tasks := slices.Clone(s.tasks)
	i := slices.IndexFunc(tasks, func(t Task) bool { return t.ID == id })
	if i < 0 {
		s.mu.Unlock()
		return errs.New("NOT_FOUND", "任务不存在。", nil)
	}
	if archived {
		for _, call := range s.calls {
			if call.record.TaskID == id {
				s.mu.Unlock()
				return errs.New("TASK_BUSY", "任务仍有调用，请结束后归档。", nil)
			}
		}
		for _, p := range s.patches {
			if p.Record.TaskID == id {
				s.mu.Unlock()
				return errs.New("TASK_PENDING", "请先处理并保存待审阅建议，再归档任务。", nil)
			}
		}
	}
	tasks[i].Archived = archived
	tasks[i].Updated = time.Now().UTC()
	e := s.saveTasks(ctx, tasks)
	s.mu.Unlock()
	if e == nil {
		s.Notify()
	}
	return e
}
