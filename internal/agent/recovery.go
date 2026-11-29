package agent

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
)

// Retry is explicit, serialized with writes, and preserves the error until all
// metadata can be read. Payload failures stay attached to their proposal IDs.
func (s *Session) RetryRecovery(ctx context.Context) error {
	unlock, e := s.Lock(ctx)
	if e != nil {
		return e
	}
	defer unlock()
	s.mu.Lock()
	if len(s.calls) > 0 {
		s.mu.Unlock()
		return errs.New("TASK_BUSY", "请等待当前调用结束后重试恢复。", nil)
	}
	s.tasksLoaded = false
	s.tasksError = nil
	e = s.loadTasks()
	s.mu.Unlock()
	if e == nil {
		s.Notify()
	}
	return e
}
func (s *Session) cleanProposalOrphans() error {
	dir := filepath.Join(s.History.dir, "proposals")
	entries, e := os.ReadDir(dir)
	if os.IsNotExist(e) {
		return nil
	}
	if e != nil {
		return e
	}
	for _, entry := range entries {
		name := entry.Name()
		id := strings.TrimSuffix(name, ".json")
		if !entry.IsDir() && name == id+".json" && validTaskID(id) {
			if _, keep := s.patches[id]; !keep {
				if e = os.Remove(filepath.Join(dir, name)); e != nil {
					return e
				}
			}
		}
	}
	return nil
}
func (h *History) removeTaskRecords(ctx context.Context, ids map[string]bool) error {
	if len(ids) == 0 {
		return nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	records, e := h.readRecords()
	if e != nil {
		return e
	}
	records = slices.DeleteFunc(records, func(r Record) bool { return ids[r.TaskID] && !h.protected(r) })
	if e = h.store(ctx, records); e != nil {
		return e
	}
	return h.prune(filepath.Join(h.dir, "snapshots"), records)
}
