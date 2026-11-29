package agent

import (
	"os"
	"path/filepath"

	"github.com/lyone0x/kern/internal/errs"
)

// Reject before preparing an on-disk change when protected snapshots alone
// would exceed the bound. Completed history remains eligible for LRU eviction.
func (h *History) reserveSnapshot(records []Record, next Record, size int64) error {
	if next.Before == "" {
		return nil
	}
	count, total := 1, size
	for _, r := range records {
		if r.ID == next.ID || r.Before == "" || r.Status == "failed" || !h.protected(r) {
			continue
		}
		if !validTaskID(r.ID) {
			return errs.New("AUDIT_FAILED", "操作记录标识无效，未清理历史。", nil)
		}
		info, e := os.Stat(filepath.Join(h.dir, "snapshots", r.ID+".bin"))
		if os.IsNotExist(e) {
			continue
		}
		if e != nil {
			return e
		}
		count++
		total += info.Size()
	}
	if count > maxSnapshots || total > maxBytes {
		return errs.New("SNAPSHOTS_FULL", "快照容量已满，请先结束或归档任务；文档未修改。", nil)
	}
	return nil
}
