package cli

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
	return Edit{agent.Record{Action: m.Command, Path: t.path, Section: m.Section, Before: v, After: document.Version(next)}, old, next, mode}, nil
}

// Check again at the commit point, including each sharing-lock retry. A new
// file is published with a non-replacing hard link: an intervening creator wins.
func commitBytes(ctx context.Context, t *target, e Edit, guard func() error) error {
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
			err := t.parent.Link(tmp, t.name)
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
		return t.parent.Rename(tmp, t.name)
	})
}
func writeNote(ctx context.Context, dir string, allowed []string, m Mutation, session *agent.Session) (any, error) {
	t, err := locate(allowed, m.Path)
	if err != nil {
		return nil, err
	}
	defer t.parent.Close()
	e, err := prepare(t, m)
	if err != nil {
		return nil, err
	}
	if e.Record.Before == e.Record.After {
		return map[string]any{"path": t.path, "version": e.Record.After, "changed": false}, nil
	}
	hist := agent.NewHistory(dir)
	g := publishGuard{session: session, path: t.path, version: e.Record.Before}
	defer g.close()
	stage := func() (any, error) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		r, err := session.Stage(e.Record, e.Before, e.After)
		if err != nil {
			return nil, err
		}
		return map[string]any{"path": t.path, "version": r.Before, "activityId": r.ID, "status": "staged", "changed": false}, nil
	}
	if session != nil {
		hist = session.History
		if err = g.check(ctx); codeIs(err, "DRAFT_NOW_DIRTY") {
			return stage()
		} else if err != nil {
			return nil, err
		}
	}
	r, err := hist.Apply(ctx, e.Record, e.Before, func() error {
		return errs.Wrap(commitBytes(ctx, t, e, func() error {
			if err := g.check(ctx); err != nil {
				return err
			}
			if session != nil && session.BeforeWrite != nil {
				session.BeforeWrite(t.path, e.Record.After)
			}
			return ctx.Err()
		}), "SAVE_FAILED", "写入文档失败。")
	})
	if codeIs(err, "DRAFT_NOW_DIRTY") {
		return stage()
	}
	if err != nil {
		return nil, err
	}
	if session != nil {
		session.Applied(r)
	}
	return map[string]any{"path": t.path, "version": r.After, "activityId": r.ID, "status": "applied", "changed": true}, nil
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
