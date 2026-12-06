package toolcall

import (
	"context"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"os"
)

// Only the GUI exposes these review operations. The ID never supplies a path or permission.
func (r Runner) Merge(ctx context.Context, id, version, draft string) (string, error) {
	unlock, e := r.Agent.Lock(ctx)
	if e != nil {
		return "", e
	}
	defer unlock()
	p, e := r.Agent.Patch(id)
	if e != nil {
		return "", e
	}
	c, e := r.Store.LoadConfig()
	if e != nil {
		return "", e
	}
	raw, e := readMarkdown(roots(c), p.Record.Path)
	if e != nil {
		return "", e
	}
	if document.Version(raw) != version || version != p.Record.Before {
		return "", conflict(document.Version(raw))
	}
	return agent.MergeDraft(p.Base, draft, p.Proposal)
}
func (r Runner) Rollback(ctx context.Context, id string) error {
	unlock, e := r.Agent.Lock(ctx)
	if e != nil {
		return e
	}
	defer unlock()
	hist := r.Agent.History
	old, snap, e := hist.Snapshot(id)
	if e != nil {
		return e
	}
	c, e := r.Store.LoadConfig()
	if e != nil {
		return e
	}
	t, e := locate(roots(c), old.Path)
	if e != nil {
		return e
	}
	defer t.parent.Close()
	current, mode, e := t.read()
	if e != nil {
		return e
	}
	if document.Version(current) != old.After {
		return conflict(document.Version(current))
	}
	if mode&0200 == 0 {
		return errs.New("PERMISSION_DENIED", "只读文件不可撤回。", nil)
	}
	h, release, e := r.Agent.Inspect(ctx, t.path, old.After)
	if e != nil {
		return e
	}
	defer release()
	if h.Kind == "dirty" {
		return errs.New("CONFLICT", "文档有未保存的草稿，未撤回。", nil)
	}
	undo := agent.Record{TaskID: old.TaskID, UndoOf: id, Action: "rollback", Path: t.path, Section: old.Section, Before: old.After, After: old.Before}
	g := publishGuard{session: r.Agent, path: t.path, version: old.After}
	defer g.close()
	check := func() error {
		e := g.check(ctx)
		if codeIs(e, "DRAFT_NOW_DIRTY") {
			return errs.New("CONFLICT", "草稿已变化，未撤回。", nil)
		}
		return e
	}
	result, e := hist.Apply(ctx, undo, current, func() error {
		if old.Before == "" { // Undo a creation through the system recycle bin, never unlink a user's note.
			if e := check(); e != nil {
				return e
			}
			raw, _, e := t.read()
			if e != nil {
				return e
			}
			if document.Version(raw) != old.After {
				return conflict(document.Version(raw))
			}
			a, e := t.parent.Stat(t.name)
			if e != nil {
				return e
			}
			b, e := os.Lstat(t.path)
			if e != nil {
				return e
			}
			if !os.SameFile(a, b) || !b.Mode().IsRegular() {
				return denied()
			}
			return platform.Trash(t.path)
		}
		if r.Agent.BeforeWrite != nil {
			r.Agent.BeforeWrite(t.path, old.Before)
		}
		return commitBytes(ctx, t, Edit{Record: undo, Before: current, After: snap, Mode: mode}, check, nil)
	})
	if e == nil {
		r.Agent.Applied(result)
	}
	return e
}
