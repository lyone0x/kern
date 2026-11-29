// Package agent records each durable edit separately from user documents.
package agent

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

const maxSnapshots = 50
const maxBytes = 50 << 20
const maxRecords = 200

type Record struct {
	ID            string    `json:"id"`
	TaskID        string    `json:"taskId,omitempty"`
	CallID        string    `json:"callId,omitempty"`
	ErrorCode     string    `json:"errorCode,omitempty"`
	Time          time.Time `json:"time"`
	Action        string    `json:"action"`
	Path          string    `json:"path"`
	Section       string    `json:"sectionId,omitempty"`
	Before        string    `json:"beforeVersion,omitempty"`
	After         string    `json:"version"`
	Status        string    `json:"status"`
	UndoOf        string    `json:"undoOf,omitempty"`
	CanRollback   bool      `json:"canRollback,omitempty"`
	RecoveryError string    `json:"recoveryError,omitempty"`
	Recovered     bool      `json:"recovered,omitempty"`
}

func NewID() string { var b [16]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }

type History struct {
	dir            string
	mu             sync.Mutex   // Serialize audit changes and snapshot pruning.
	fileMu         sync.RWMutex // Protect only file IO, never the editor confirmation.
	protectionMu   sync.RWMutex
	protectedTasks map[string]bool
	protectedIDs   map[string]bool
	inflight       map[string]bool
}

func NewHistory(dataDir string) *History {
	return &History{dir: filepath.Join(dataDir, "agent"), inflight: map[string]bool{}}
}

// Append uses the same serialized audit stream as file mutations. Existing IDs
// are updated rather than duplicated when a request changes outcome.
func (h *History) Append(ctx context.Context, r Record) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	records, e := h.readRecords()
	if e != nil {
		return e
	}
	if e = os.MkdirAll(h.dir, 0700); e != nil {
		return e
	}
	i := slices.IndexFunc(records, func(old Record) bool { return old.ID == r.ID })
	if i < 0 {
		records = append(records, r)
	} else {
		records[i] = r
	}
	if err := h.store(ctx, records); err != nil {
		return err
	}
	bounded, err := h.bounded(records)
	if err != nil {
		return err
	}
	return h.prune(filepath.Join(h.dir, "snapshots"), bounded)
}
func (h *History) List() ([]Record, error) {
	rows, err := h.readRecords()
	h.protectionMu.RLock()
	defer h.protectionMu.RUnlock()
	for i := range rows {
		if !h.inflight[rows[i].ID] {
			switch rows[i].Status {
			case "running":
				rows[i].Status = "interrupted"
			case "prepared":
				rows[i].Status = "unknown"
			}
		}
	}
	return rows, err
}

// Windows readers cannot open the file during atomic replacement. The shorter
// IO lock lets status reads proceed while an edit waits for a UI confirmation.
func (h *History) readRecords() ([]Record, error) {
	h.fileMu.RLock()
	defer h.fileMu.RUnlock()
	raw, err := readBounded(filepath.Join(h.dir, "history.jsonl"), 8<<20)
	if os.IsNotExist(err) {
		if _, markerErr := os.Stat(filepath.Join(h.dir, "history.version")); markerErr == nil || !os.IsNotExist(markerErr) {
			return nil, errs.New("AUDIT_FAILED", "操作历史缺失，请恢复记录后重试；未建立空历史。", nil)
		}
		return []Record{}, nil
	}
	if err != nil {
		return nil, err
	}
	records := []Record{}
	for line := range bytes.Lines(raw) {
		var r Record
		if err := json.Unmarshal(line, &r); err != nil {
			return nil, errs.New("AUDIT_FAILED", "操作记录损坏，未改写原记录。", nil)
		}
		records = append(records, r)
	}
	return records, nil
}
func (h *History) store(ctx context.Context, records []Record) error {
	h.fileMu.Lock()
	defer h.fileMu.Unlock()
	bounded, err := h.bounded(records)
	if err != nil {
		return err
	}
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	for _, r := range bounded {
		if err := enc.Encode(r); err != nil {
			return err
		}
	}
	if b.Len() > 8<<20 {
		return errs.New("HISTORY_FULL", "操作历史超过容量，未改写记录。", nil)
	}
	marker := filepath.Join(h.dir, "history.version")
	if _, e := os.Stat(marker); os.IsNotExist(e) {
		if e = platform.AtomicWrite(ctx, marker, []byte("1\n"), 0600); e != nil {
			return e
		}
	} else if e != nil {
		return e
	}
	return platform.AtomicWrite(ctx, filepath.Join(h.dir, "history.jsonl"), b.Bytes(), 0600)
}

// Apply is called under the writer lease (or the desktop scheduler's lock).
// Persist the original bytes and intent BEFORE the caller touches the note. If
// interrupted, a prepared record is evidence of an unknown outcome, never success.
func (h *History) Apply(ctx context.Context, r Record, original []byte, commit func() error) (result Record, outcome error) {
	attempted := false
	defer func() {
		if outcome != nil && !attempted {
			result.Status = "failed"
		}
	}()
	h.mu.Lock()
	locked := true
	defer func() {
		if locked {
			h.mu.Unlock()
		}
	}()
	records, err := h.readRecords()
	if err != nil {
		return r, err
	}
	snap := filepath.Join(h.dir, "snapshots")
	if err = os.MkdirAll(snap, 0700); err != nil {
		return r, err
	}
	if r.ID == "" {
		r.ID = NewID()
	}
	if r.Time.IsZero() {
		r.Time = time.Now().UTC()
	}
	r.Status = "prepared"
	owned := h.startCall(r.ID)
	if owned {
		defer h.endCall(r.ID)
	}
	if err = h.reserveSnapshot(records, r, int64(len(original))); err != nil {
		return r, err
	}
	if r.Before != "" {
		if len(original) > maxBytes {
			return r, errs.New("SNAPSHOT_TOO_LARGE", "原文件超过快照容量，未执行修改。", nil)
		}
		if err = platform.AtomicWrite(ctx, filepath.Join(snap, r.ID+".bin"), original, 0600); err != nil {
			return r, errs.Wrap(err, "AUDIT_FAILED", "无法保存修改前快照。")
		}
	}
	i := slices.IndexFunc(records, func(old Record) bool { return old.ID == r.ID })
	if i < 0 {
		records = append(records, r)
		i = len(records) - 1
	} else {
		records[i] = r
	}
	if err = h.store(ctx, records); err != nil {
		return r, errs.Wrap(err, "AUDIT_FAILED", "无法记录写入意图；文档未变更。")
	}
	h.mu.Unlock()
	locked = false
	attempted = true
	commitErr := commit()
	h.mu.Lock()
	locked = true
	records, err = h.readRecords()
	if err != nil {
		return r, errs.New("AUDIT_PENDING", "提交结果尚未记入历史，请核对磁盘后重试。", r.ID)
	}
	i = slices.IndexFunc(records, func(old Record) bool { return old.ID == r.ID })
	if i < 0 {
		return r, errs.New("AUDIT_PENDING", "提交记录缺失，请核对磁盘后重试。", r.ID)
	}
	if commitErr != nil {
		r.Status = "failed"
	} else {
		r.Status = "applied"
	}
	records[i] = r
	if err = h.store(context.WithoutCancel(ctx), records); err != nil {
		return r, errs.New("AUDIT_PENDING", "提交结果未能记入日志，请先核对磁盘版本，不要盲目重试。", r.ID)
	}
	bounded, err := h.bounded(records)
	if err != nil {
		return r, err
	}
	if err = h.prune(snap, bounded); err != nil {
		return r, errs.Wrap(err, "AUDIT_FAILED", "快照清理失败，请先核对操作记录。")
	}
	return r, commitErr
}
func (h *History) prune(dir string, records []Record) error {
	keep := map[string]bool{}
	type candidate struct {
		name   string
		size   int64
		used   time.Time
		pinned bool
	}
	var candidates []candidate
	var total int64
	for i := len(records) - 1; i >= 0; i-- {
		r := records[i]
		if r.Before == "" || r.Status == "failed" {
			continue
		}
		if len(r.ID) != 32 {
			return fmt.Errorf("invalid activity id")
		}
		if _, err := hex.DecodeString(r.ID); err != nil {
			return err
		}
		name := r.ID + ".bin"
		info, err := os.Stat(filepath.Join(dir, name))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return err
		}
		candidates = append(candidates, candidate{name, info.Size(), info.ModTime(), h.protected(r)})
	}
	slices.SortStableFunc(candidates, func(a, b candidate) int {
		if a.pinned != b.pinned {
			if a.pinned {
				return -1
			}
			return 1
		}
		return cmp.Compare(b.used.UnixNano(), a.used.UnixNano())
	})
	for _, c := range candidates {
		if c.pinned && (len(keep) >= maxSnapshots || c.size > maxBytes-total) {
			return errs.New("SNAPSHOTS_FULL", "受保护的快照已满，请先结束或归档任务。", nil)
		}
		if len(keep) < maxSnapshots && c.size <= maxBytes-total {
			keep[c.name] = true
			total += c.size
		}
	}
	entries, err := os.ReadDir(dir)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, e := range entries {
		n := e.Name()
		if !keep[n] && len(n) == 36 && filepath.Ext(n) == ".bin" && !e.IsDir() {
			if _, err := hex.DecodeString(n[:32]); err == nil {
				if err = os.Remove(filepath.Join(dir, n)); err != nil {
					return err
				}
			}
		}
	}
	return nil
}
func (h *History) Snapshot(id string) (Record, []byte, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	records, err := h.readRecords()
	if err != nil {
		return Record{}, nil, err
	}
	i := slices.IndexFunc(records, func(r Record) bool { return r.ID == id && r.Status == "applied" })
	if i < 0 || len(id) != 32 {
		return Record{}, nil, errs.New("NOT_FOUND", "找不到可撤回的操作。", nil)
	}
	if _, err := hex.DecodeString(id); err != nil {
		return Record{}, nil, err
	}
	r := records[i]
	if r.UndoOf != "" || slices.ContainsFunc(records, func(other Record) bool { return other.UndoOf == id && other.Status == "applied" }) {
		return r, nil, errs.New("CONFLICT", "操作已撤回或不可重复撤回。", nil)
	}
	if r.Before == "" {
		return r, nil, nil
	}
	path := filepath.Join(h.dir, "snapshots", id+".bin")
	data, err := os.ReadFile(path)
	if err != nil {
		return r, nil, errs.Wrap(err, "READ_FAILED", "快照已过期或不可用。")
	}
	if fmt.Sprintf("sha256:%x", sha256.Sum256(data)) != r.Before {
		return r, nil, errs.New("CONFLICT", "快照校验失败，原文件未改变。", nil)
	}
	now := time.Now()
	if err = os.Chtimes(path, now, now); err != nil {
		return r, nil, err
	}
	return r, data, nil
}

// Read-only eligibility hint. Rollback rechecks scope, content hash and the live draft.
func (h *History) MarkAvailable(records []Record) {
	undone := map[string]bool{}
	for i := len(records) - 1; i >= 0; i-- {
		r := &records[i]
		r.CanRollback = false
		if r.Status != "applied" {
			continue
		}
		if r.UndoOf != "" {
			undone[r.UndoOf] = true
			continue
		}
		if undone[r.ID] || len(r.ID) != 32 {
			continue
		}
		if _, e := hex.DecodeString(r.ID); e != nil {
			continue
		}
		if r.Before == "" {
			r.CanRollback = true
		} else if _, e := os.Stat(filepath.Join(h.dir, "snapshots", r.ID+".bin")); e == nil {
			r.CanRollback = true
		}
	}
}

// Reconstruct an old result only when the snapshot hash proves it is that version.
func (h *History) VersionBytes(path, version string) ([]byte, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	records, e := h.readRecords()
	if e != nil {
		return nil, e
	}
	for _, r := range slices.Backward(records) {
		if platform.Key(r.Path) != platform.Key(path) || r.Before != version || len(r.ID) != 32 {
			continue
		}
		if _, e = hex.DecodeString(r.ID); e != nil {
			continue
		}
		p := filepath.Join(h.dir, "snapshots", r.ID+".bin")
		raw, e := os.ReadFile(p)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil {
			return nil, e
		}
		if fmt.Sprintf("sha256:%x", sha256.Sum256(raw)) != version {
			return nil, errs.New("CONFLICT", "历史快照校验失败。", nil)
		}
		now := time.Now()
		if e = os.Chtimes(p, now, now); e != nil {
			return nil, e
		}
		return raw, nil
	}
	return nil, errs.New("SNAPSHOT_EXPIRED", "该版本未留存，不能用当前文件代替历史版本。", nil)
}
