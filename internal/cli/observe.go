package cli

import (
	"context"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/markdown"
	"slices"
	"strings"
)

type Inspection struct {
	Path    string `json:"path"`
	Content string `json:"content"`
	Start   int    `json:"start"`
	End     int    `json:"end"`
}

func sectionRange(raw []byte, id string) (int, int, error) {
	if id == "" {
		return 1, 1, nil
	}
	idx, e := markdown.Parse(raw)
	if e != nil {
		return 0, 0, e
	}
	for _, s := range idx.Sections {
		if s.ID == id {
			return s.StartLine, s.EndLine, nil
		}
	}
	return 0, 0, errs.New("SECTION_NOT_FOUND", "章节不存在。", nil)
}

// An activity id is not a path grant. Recheck current scope even for old snapshots.
func (r Runner) InspectActivity(ctx context.Context, id string) (Inspection, error) {
	state, e := r.Agent.State()
	if e != nil {
		return Inspection{}, e
	}
	i := slices.IndexFunc(state.Activities, func(a agent.Record) bool { return a.ID == id })
	if i < 0 {
		return Inspection{}, errs.New("NOT_FOUND", "找不到这条操作。", nil)
	}
	a := state.Activities[i]
	c, e := r.Store.LoadConfig()
	if e != nil {
		return Inspection{}, e
	}
	t, e := locate(roots(c), a.Path)
	if e != nil {
		return Inspection{}, e
	}
	defer t.parent.Close()
	if e = ctx.Err(); e != nil {
		return Inspection{}, e
	}
	var raw []byte
	if a.Status == "staged" {
		p, e := r.Agent.Patch(id)
		if e != nil {
			return Inspection{}, e
		}
		raw = []byte(p.Proposal)
	} else {
		raw, _, e = t.read()
		if e != nil && !codeIs(e, "NOT_FOUND") {
			return Inspection{}, e
		}
		if a.After == "" && a.Action == "rollback" {
			return Inspection{}, errs.New("NOT_FOUND", "该次撤回已移除新建的文件。", nil)
		}
		if e != nil || document.Version(raw) != a.After {
			raw, e = r.Agent.History.VersionBytes(a.Path, a.After)
			if e != nil {
				return Inspection{}, e
			}
		}
	}
	start, end, e := sectionRange(raw, a.Section)
	if e != nil {
		return Inspection{}, e
	}
	text := strings.ReplaceAll(strings.TrimPrefix(string(raw), "\ufeff"), "\r\n", "\n")
	if a.Action == "doc frontmatter" && strings.HasPrefix(text, "---\n") {
		lines := strings.Split(text, "\n")
		for i := 1; i < len(lines); i++ {
			if strings.TrimSpace(lines[i]) == "---" {
				end = i + 1
				break
			}
		}
	}
	return Inspection{a.Path, text, start, end}, nil
}
func (r Runner) openInUI(ctx context.Context, allowed []string, args []string) (any, error) {
	f := flags("doc open")
	path := f.String("path", "", "Document path")
	id := f.String("section-id", "", "Section id")
	space := f.String("space", "agent", "agent or human")
	if e := parse(f, args); e != nil {
		return nil, e
	}
	if *space != "agent" && *space != "human" {
		return nil, errs.New("INVALID_ARGUMENT", "空间必须为 agent 或 human。", nil)
	}
	if !r.Online || r.Agent == nil {
		return nil, errs.New("GUI_REQUIRED", "请先打开 Kern 桌面窗口。", nil)
	}
	t, e := locate(allowed, *path)
	if e != nil {
		return nil, e
	}
	defer t.parent.Close()
	raw, _, e := t.read()
	if e != nil {
		return nil, e
	}
	start, _, e := sectionRange(raw, *id)
	if e != nil {
		return nil, e
	}
	if *space == "human" {
		if r.HumanOpen == nil {
			return nil, errs.New("GUI_REQUIRED", "窗口暂不可用。", nil)
		}
		if e = r.HumanOpen(t.path, start); e != nil {
			return nil, e
		}
	}
	a := r.Agent.ObserveContext(ctx, "doc open", t.path, *id, document.Version(raw))
	return map[string]any{"path": t.path, "space": *space, "activityId": a.ID, "line": start}, nil
}

// Takeover explicitly opens today's disk document; a stale historical snapshot
// need not exist. Never grant authority from the activity path alone.
func (r Runner) AuthorizeTakeover(ctx context.Context, id string) error {
	state, e := r.Agent.State()
	if e != nil {
		return e
	}
	for _, a := range state.Activities {
		if a.ID == id {
			c, e := r.Store.LoadConfig()
			if e != nil {
				return e
			}
			_, e = readMarkdown(roots(c), a.Path)
			if e != nil {
				return e
			}
			return ctx.Err()
		}
	}
	return errs.New("NOT_FOUND", "找不到这条操作。", nil)
}
