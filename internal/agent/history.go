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
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

const maxSnapshots = 50
const maxBytes = 50 << 20
const maxRecords = 200

type Record struct {
	ID          string    `json:"id"`
	Time        time.Time `json:"time"`
	Action      string    `json:"action"`
	Path        string    `json:"path"`
	Section     string    `json:"sectionId,omitempty"`
	Before      string    `json:"beforeVersion,omitempty"`
	After       string    `json:"version"`
	Status      string    `json:"status"`
	UndoOf      string    `json:"undoOf,omitempty"`
	CanRollback bool      `json:"canRollback,omitempty"`
}

func NewID() string { var b [16]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }

type History struct{ dir string }

func NewHistory(dataDir string) *History { return &History{filepath.Join(dataDir, "agent")} }
func (h *History) List() ([]Record, error) {
	raw, err := os.ReadFile(filepath.Join(h.dir, "history.jsonl"))
	if os.IsNotExist(err) {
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
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	for _, r := range records[max(0, len(records)-maxRecords):] {
		if err := enc.Encode(r); err != nil {
			return err
		}
	}
	return platform.AtomicWrite(ctx, filepath.Join(h.dir, "history.jsonl"), b.Bytes(), 0600)
}

// Apply is called under the writer lease (or the desktop scheduler's lock).
// Persist the original bytes and intent BEFORE the caller touches the note. If
// interrupted, a prepared record is evidence of an unknown outcome, never success.
func (h *History) Apply(ctx context.Context, r Record, original []byte, commit func() error) (Record, error) {
	records, err := h.List()
	if err != nil {
		return r, err
	}
	snap := filepath.Join(h.dir, "snapshots")
	if err = os.MkdirAll(snap, 0700); err != nil {
		return r, err
	}
	r.ID = NewID()
	r.Time = time.Now().UTC()
	r.Status = "prepared"
	if r.Before != "" {
		if len(original) > maxBytes {
			return r, errs.New("SNAPSHOT_TOO_LARGE", "原文件超过快照容量，未执行修改。", nil)
		}
		if err = platform.AtomicWrite(ctx, filepath.Join(snap, r.ID+".bin"), original, 0600); err != nil {
			return r, errs.Wrap(err, "AUDIT_FAILED", "无法保存修改前快照。")
		}
	}
	records = append(records, r)
	if err = h.store(ctx, records); err != nil {
		return r, errs.Wrap(err, "AUDIT_FAILED", "无法记录写入意图；文档未变更。")
	}
	commitErr := commit()
	if commitErr != nil {
		r.Status = "failed"
	} else {
		r.Status = "applied"
	}
	records[len(records)-1] = r
	if err = h.store(context.WithoutCancel(ctx), records); err != nil {
		return r, errs.New("AUDIT_PENDING", "提交结果未能记入日志，请先核对磁盘版本，不要盲目重试。", r.ID)
	}
	if err = h.prune(snap, records); err != nil {
		return r, errs.Wrap(err, "AUDIT_FAILED", "快照清理失败，请先核对操作记录。")
	}
	return r, commitErr
}
func (h *History) prune(dir string, records []Record) error {
	keep := map[string]bool{}
	type candidate struct {
		name string
		size int64
		used time.Time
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
		candidates = append(candidates, candidate{name, info.Size(), info.ModTime()})
	}
	slices.SortStableFunc(candidates, func(a, b candidate) int { return cmp.Compare(b.used.UnixNano(), a.used.UnixNano()) })
	for _, c := range candidates {
		if len(keep) < maxSnapshots && c.size <= maxBytes-total {
			keep[c.name] = true
			total += c.size
		}
	}
	entries, err := os.ReadDir(dir)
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
	records, err := h.List()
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
	records, e := h.List()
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
