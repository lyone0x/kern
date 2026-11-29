package agent

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

func (s *Session) Stage(ctx context.Context, r Record, before, after []byte) (Record, error) {
	if e := s.CheckWrite(ctx); e != nil {
		return r, e
	}
	if r.ID == "" {
		r.ID = NewID()
	}
	if r.Time.IsZero() {
		r.Time = time.Now().UTC()
	}
	r.Status = "staged"
	body, e := json.Marshal(proposalBody{before, after})
	if e != nil {
		return r, e
	}
	p := Patch{Record: r, Base: editorText(before), Proposal: editorText(after), ref: proposalRef{Record: r, Hash: fmt.Sprintf("sha256:%x", sha256.Sum256(body)), Bytes: int64(len(before) + len(after))}}
	// Prepare the immutable payload without holding the publication gate. A pause
	// can still win before the small manifest adds this proposal to the queue.
	if p.ref.Bytes > maxBytes {
		return r, errs.New("STAGING_FULL", "建议超过容量，未接收修改。", nil)
	}
	if e = os.MkdirAll(filepath.Join(s.History.dir, "proposals"), 0700); e != nil {
		return r, e
	}
	if e = platform.AtomicWriteChecked(ctx, s.proposalPath(r.ID), body, 0600, nil, true); e != nil {
		return r, errs.Wrap(e, "STAGING_FAILED", "建议未能可靠保存，未接收修改。")
	}
	reserved := r
	reserved.Status = "prepared"
	owned := s.History.startCall(r.ID)
	if owned {
		defer s.History.endCall(r.ID)
	}
	if e = s.History.Append(ctx, reserved); e != nil {
		_ = os.Remove(s.proposalPath(r.ID))
		return r, e
	}
	e = s.CommitWrite(ctx, func() error {
		s.mu.Lock()
		defer s.mu.Unlock()
		total := p.ref.Bytes
		for _, old := range s.patches {
			total += old.ref.Bytes
		}
		if total > maxBytes || len(s.patches) >= 50 {
			return errs.New("STAGING_FULL", "待审阅修改过多，请先处理已有建议。", nil)
		}
		patches := maps.Clone(s.patches)
		patches[r.ID] = p
		return s.saveState(ctx, s.tasks, s.paused, patches)
	})
	if e != nil {
		reserved.Status = "failed"
		_ = s.History.Append(context.WithoutCancel(ctx), reserved)
		_ = os.Remove(s.proposalPath(r.ID))
		return r, e
	}
	if e = s.History.Append(context.WithoutCancel(ctx), r); e != nil {
		s.signal(r)
		return r, errs.Wrap(e, "AUDIT_PENDING", "建议已保存，操作记录尚未同步；请先核对待审阅建议。")
	}
	s.signal(r)
	return r, nil
}
func (s *Session) Patch(id string) (Patch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.loadTasks(); e != nil {
		return Patch{}, e
	}
	p, ok := s.patches[id]
	if !ok || p.Record.Status == "discarded" {
		return p, errs.New("NOT_FOUND", "该暂存建议已处理或不存在。", nil)
	}
	return p, p.loadError
}
func (s *Session) Finish(id string, accepted bool) error {
	s.mu.Lock()
	if e := s.loadTasks(); e != nil {
		s.mu.Unlock()
		return e
	}
	p, ok := s.patches[id]
	if !ok {
		s.mu.Unlock()
		return errs.New("NOT_FOUND", "该建议已处理。", nil)
	}
	if accepted && p.loadError != nil {
		s.mu.Unlock()
		return p.loadError
	}
	p.Record.Status = "discarded"
	if accepted {
		p.Record.Status = "merged"
	}
	patches := maps.Clone(s.patches)
	patches[id] = p
	e := s.saveState(context.Background(), s.tasks, s.paused, patches)
	s.mu.Unlock()
	if e != nil {
		return e
	}
	// The manifest holds the decision until the audit is durable. A failure here
	// leaves a recoverable decision, never an acknowledgement with no evidence.
	if e = s.History.Append(context.Background(), p.Record); e != nil {
		return e
	}
	if !accepted {
		if e = s.retireProposal(id); e != nil {
			return e
		}
	}
	s.signal(p.Record)
	return nil
}
func (s *Session) retireProposal(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	patches := maps.Clone(s.patches)
	delete(patches, id)
	if e := s.saveState(context.Background(), s.tasks, s.paused, patches); e != nil {
		return e
	}
	if e := os.Remove(s.proposalPath(id)); e != nil && !os.IsNotExist(e) {
		return errs.Wrap(e, "STAGING_FAILED", "建议已处理，但恢复文件尚未清理。")
	}
	return nil
}

// Called only after an explicit successful document save, under the shared file
// lane. Later editing/undo is the user's choice; pending suggestions stay intact.
func (s *Session) ConfirmSaved(path string) error {
	s.mu.Lock()
	if e := s.loadTasks(); e != nil {
		s.mu.Unlock()
		return e
	}
	var ids []string
	for id, p := range s.patches {
		if p.Record.Status == "merged" && platform.Key(p.Record.Path) == platform.Key(path) {
			ids = append(ids, id)
		}
	}
	s.mu.Unlock()
	for _, id := range ids {
		if e := s.retireProposal(id); e != nil {
			return e
		}
	}
	return nil
}
