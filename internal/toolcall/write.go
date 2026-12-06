package toolcall

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/markdown"
	"github.com/lyone0x/kern/internal/platform"
	"os"
	"unicode/utf8"
)

type Mutation struct {
	Command, Path, Section, Op, Content, Expected string
	Overwrite                                     bool
	Set                                           map[string]json.RawMessage
	Unset                                         []string
}
type Edit struct {
	Record        agent.Record
	Before, After []byte
	Mode          os.FileMode
	Section       *markdown.Section
}

func codeIs(err error, code string) bool {
	var app *errs.AppError
	return errors.As(err, &app) && app.Code == code
}
func conflict(version string) error {
	return errs.New("CONFLICT", "磁盘版本已改变或未提供匹配的版本，请重新读取。", map[string]string{"version": version})
}
func prepare(t *target, m Mutation) (Edit, error) {
	old, mode, err := t.read()
	exists := err == nil
	if !exists && !codeIs(err, "NOT_FOUND") {
		return Edit{}, err
	}
	v := ""
	if exists {
		v = document.Version(old)
	} else {
		mode = 0600
	}
	if m.Command == "doc create" {
		if exists && !m.Overwrite {
			return Edit{}, errs.New("ALREADY_EXISTS", "目标文档已存在。", nil)
		}
		if m.Expected != v {
			return Edit{}, conflict(v)
		}
	} else {
		if !exists {
			return Edit{}, err
		}
		if m.Expected != v {
			return Edit{}, conflict(v)
		}
	}
	if exists && mode.Perm()&0200 == 0 {
		return Edit{}, errs.New("PERMISSION_DENIED", "文档为只读。", nil)
	}
	var next []byte
	switch m.Command {
	case "doc create":
		next = []byte(m.Content)
		if len(m.Set) > 0 {
			next, err = markdown.UpdateFrontmatter(next, m.Set, nil)
		} else {
			err = nil
		}
	case "doc patch":
		next, err = markdown.PatchSection(old, m.Section, m.Op, m.Content)
	case "doc frontmatter":
		next, err = markdown.UpdateFrontmatter(old, m.Set, m.Unset)
	default:
		return Edit{}, errs.New("UNSUPPORTED_COMMAND", "未知写操作。", nil)
	}
	if err != nil {
		return Edit{}, err
	}
	if !utf8.Valid(next) || bytes.IndexByte(next, 0) >= 0 {
		return Edit{}, errs.New("BINARY_FILE", "内容必须是 UTF-8 文本。", nil)
	}
	edit := Edit{Record: agent.Record{Action: m.Command, Path: t.path, Section: m.Section, Before: v, After: document.Version(next)}, Before: old, After: next, Mode: mode}
	if m.Command == "doc patch" {
		before, err := markdown.Parse(old)
		if err != nil {
			return Edit{}, err
		}
		after, err := markdown.Parse(next)
		if err != nil {
			return Edit{}, err
		}
		for i, section := range before.Sections {
			if section.ID == m.Section && i < len(after.Sections) {
				edit.Section = &after.Sections[i]
				break
			}
		}
	}
	return edit, nil
}

// Check again at the commit point, including each sharing-lock retry. A new
// file is published with a non-replacing hard link: an intervening creator wins.
func commitBytes(ctx context.Context, t *target, e Edit, guard func() error, publish func(func() error) error) error {
	commit := func(action func() error) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if publish != nil {
			return publish(action)
		}
		return action()
	}
	tmp := ".kern.tmp." + agent.NewID()
	f, err := t.parent.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer t.parent.Remove(tmp)
	defer f.Close()
	if _, err = f.Write(e.After); err != nil {
		return err
	}
	if err = f.Chmod(e.Mode.Perm()); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return platform.RetryRename(ctx, func() error {
		if guard != nil {
			if err := guard(); err != nil {
				return err
			}
		}
		if e.Record.Before == "" {
			err := commit(func() error { return t.parent.Link(tmp, t.name) })
			if os.IsExist(err) {
				return errs.New("ALREADY_EXISTS", "目标文档已存在。", nil)
			}
			return err
		}
		current, mode, err := t.read()
		if err != nil {
			return err
		}
		if v := document.Version(current); v != e.Record.Before {
			return conflict(v)
		}
		if mode&0200 == 0 {
			return errs.New("PERMISSION_DENIED", "文档为只读。", nil)
		}
		return commit(func() error { return t.parent.Rename(tmp, t.name) })
	})
}
func writeNote(ctx context.Context, dir string, allowed []string, m Mutation, session, observer *agent.Session) (any, error) {
	t, err := locate(allowed, m.Path)
	if err != nil {
		return nil, err
	}
	defer t.parent.Close()
	e, err := prepare(t, m)
	if err != nil {
		return nil, err
	}
	e.Record = agent.RecordContext(ctx, e.Record)
	withSection := func(data map[string]any, key string) map[string]any {
		if e.Section != nil {
			data[key] = e.Section
		}
		return data
	}
	if e.Record.Before == e.Record.After {
		if observer != nil {
			observer.ObserveContext(ctx, m.Command, t.path, m.Section, e.Record.After)
		}
		return withSection(map[string]any{"path": t.path, "version": e.Record.After, "changed": false}, "section"), nil
	}
	hist := agent.NewHistory(dir)
	if observer != nil {
		hist = observer.History
	}
	g := publishGuard{session: session, path: t.path, version: e.Record.Before}
	defer g.close()
	stage := func() (any, error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		r, err := session.Stage(ctx, e.Record, e.Before, e.After)
		if err != nil {
			return nil, err
		}
		if observer != nil {
			observer.RecordCall(ctx, r)
		}
		return withSection(map[string]any{"path": t.path, "version": r.Before, "activityId": r.ID, "status": "staged", "changed": false}, "proposed_section"), nil
	}
	if session != nil {
		hist = session.History
		if err = g.check(ctx); codeIs(err, "DRAFT_NOW_DIRTY") {
			return stage()
		} else if err != nil {
			return nil, err
		}
	}
	check := func() error {
		if observer != nil {
			if err := observer.CheckWrite(ctx); err != nil {
				return err
			}
		}
		return g.check(ctx)
	}
	publish := func(action func() error) error {
		final := func() error {
			if session != nil && session.BeforeWrite != nil {
				session.BeforeWrite(t.path, e.Record.After)
			}
			return action()
		}
		if observer != nil {
			return observer.CommitWrite(ctx, final)
		}
		return final()
	}
	r, err := hist.Apply(ctx, e.Record, e.Before, func() error {
		return errs.Wrap(commitBytes(ctx, t, e, check, publish), "SAVE_FAILED", "写入文档失败。")
	})
	if codeIs(err, "DRAFT_NOW_DIRTY") {
		// The failed disk attempt remains in the audit. The separate proposal
		// gets its own ID so the activity list never contains duplicate keys.
		e.Record.ID = ""
		return stage()
	}
	if observer != nil && r.Status != "" {
		observer.RecordCall(ctx, r)
	}
	if err != nil {
		return nil, err
	}
	return withSection(map[string]any{"path": t.path, "version": r.After, "activityId": r.ID, "status": "applied", "changed": true}, "section"), nil
}

// Probe again after snapshot/temp-file IO, including every sharing-lock retry. A
// new edit after the final grant belongs to a later revision; reload never replaces it.
type publishGuard struct {
	session       *agent.Session
	path, version string
	releases      []func()
}

func (g *publishGuard) check(ctx context.Context) error {
	if g.session == nil {
		return ctx.Err()
	}
	h, release, e := g.session.Inspect(ctx, g.path, g.version)
	if e != nil {
		return e
	}
	g.releases = append(g.releases, release)
	if h.Kind == "dirty" {
		return errs.New("DRAFT_NOW_DIRTY", "草稿已有修改，未写入。", nil)
	}
	return ctx.Err()
}
func (g *publishGuard) close() {
	for _, done := range g.releases {
		done()
	}
}
