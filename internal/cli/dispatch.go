package cli

import (
	"context"
	"encoding/json"
	"flag"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/search"
	"io"
	"strings"
)

// Runner is constructed by a trusted entry point, not from request arguments.
type Runner struct {
	Store     *appstate.Store
	Online    bool
	Agent     *agent.Session
	HumanOpen func(path string, line int) error
}

func (r Runner) Dispatch(ctx context.Context, args []string) (data any, dispatchErr error) {
	if len(args) == 0 {
		return nil, errs.New("UNSUPPORTED_COMMAND", "需要工具命令。", nil)
	}
	name, rest := args[0], args[1:]
	if name != "search" && len(rest) > 0 {
		name += " " + rest[0]
		rest = rest[1:]
	}
	taskCommandName := strings.HasPrefix(name, "task ")
	taskID := ""
	if !taskCommandName {
		var err error
		taskID, rest, err = taskArgument(rest)
		if err != nil {
			return nil, err
		}
	}
	write := name == "doc create" || name == "doc patch" || name == "doc frontmatter"
	// Offline task metadata and audit updates share the existing writer lease.
	if !r.Online && (write || taskID != "" || taskCommandName) {
		release, err := platform.AcquireWriterLease(r.Store.Dir())
		if err != nil {
			return nil, err
		}
		defer release()
	}
	observer := r.Agent
	if observer == nil && !r.Online && (write || taskID != "" || taskCommandName) {
		observer = agent.NewSession(r.Store.Dir())
	}
	if taskCommandName {
		if observer == nil {
			return nil, errs.New("DRAFT_STATE_UNAVAILABLE", "任务状态尚未就绪。", nil)
		}
		result, err := taskCommand(ctx, observer, name, rest)
		if r.Online {
			observer.Notify()
		}
		return result, err
	}
	if taskID != "" && observer == nil {
		return nil, errs.New("DRAFT_STATE_UNAVAILABLE", "任务状态尚未就绪。", nil)
	}
	if observer != nil {
		var err error
		ctx, err = observer.BeginCall(ctx, taskID, name)
		if err != nil {
			return nil, err
		}
		defer func() {
			if err := observer.EndCall(ctx, dispatchErr); err != nil && dispatchErr == nil {
				dispatchErr = errs.New("AUDIT_PENDING", "操作已返回，但任务记录保存失败，请核对结果后重试。", nil)
			}
		}()
	}
	mode := "offline"
	if r.Online {
		mode = "online"
	}
	if write && observer != nil {
		if err := observer.CheckWrite(ctx); err != nil {
			return nil, err
		}
	}
	if write && r.Online {
		if r.Agent == nil {
			return nil, errs.New("DRAFT_STATE_UNAVAILABLE", "桌面草稿状态尚未确认，未写入磁盘。", nil)
		}
		release, err := r.Agent.Lock(ctx)
		if err != nil {
			return nil, err
		}
		defer release()
		if err = r.Agent.CheckWrite(ctx); err != nil {
			return nil, err
		}
	}
	c, err := r.Store.LoadConfig()
	if err != nil {
		return nil, err
	}
	allowed := roots(c)
	if write {
		m, err := mutationFlags(name, rest)
		if err != nil {
			return nil, err
		}
		return writeNote(ctx, r.Store.Dir(), allowed, m, r.Agent, observer)
	}
	if name == "doc open" {
		return r.openInUI(ctx, allowed, rest)
	}
	if name == "files list" || name == "search" {
		data, e := listOrSearch(ctx, allowed, c.ShowHidden, name, rest)
		if e == nil && observer != nil {
			observer.ObserveContext(ctx, name, "", "", "")
		}
		return data, e
	}
	return readCommandObserved(ctx, c, append(strings.Fields(name), rest...), mode, observer)
}
func flags(name string) *flag.FlagSet {
	f := flag.NewFlagSet(name, flag.ContinueOnError)
	f.SetOutput(io.Discard)
	f.Bool("json", true, "JSON output")
	return f
}
func parse(f *flag.FlagSet, args []string) error {
	if err := f.Parse(args); err != nil {
		return errs.New("INVALID_ARGUMENT", "命令参数无效。", err.Error())
	}
	if f.NArg() > 0 {
		return errs.New("INVALID_ARGUMENT", "存在未知参数。", f.Args())
	}
	return nil
}
func listOrSearch(ctx context.Context, allowed []string, showHidden bool, name string, args []string) (any, error) {
	f := flags(name)
	root := f.String("root", "", "Narrow the mounted roots")
	var sub, query, mode string
	var depth, limit int
	if name == "files list" {
		f.StringVar(&sub, "subdir", "", "Relative subdirectory")
		f.IntVar(&depth, "depth", 0, "Depth from root, 0 for all")
	} else {
		f.StringVar(&query, "query", "", "Search text")
		f.StringVar(&mode, "mode", "filename", "filename or content")
		f.IntVar(&limit, "limit", 50, "Maximum results")
	}
	if err := parse(f, args); err != nil {
		return nil, err
	}
	if name == "search" && (strings.TrimSpace(query) == "" || limit < 1 || limit > search.MaxResults || (mode != "filename" && mode != "content")) {
		return nil, errs.New("INVALID_ARGUMENT", "请检查查询、模式和结果上限（1–500）。", nil)
	}
	files, err := inventory(ctx, allowed, *root, sub, depth, showHidden)
	if err != nil {
		return nil, err
	}
	if name == "files list" {
		return files, nil
	}
	if mode == "filename" {
		hits, err := search.RankFiles(ctx, files, nil, query)
		if err != nil {
			return nil, err
		}
		return hits[:min(len(hits), limit)], nil
	}
	return search.SearchFiles(ctx, files, query, search.Options{Limit: limit})
}
func mutationFlags(name string, args []string) (Mutation, error) {
	m := Mutation{Command: name}
	f := flags(name)
	f.StringVar(&m.Path, "path", "", "Absolute Markdown path")
	f.StringVar(&m.Expected, "expected-version", "", "SHA-256 version from a read")
	var set, unset string
	switch name {
	case "doc create":
		f.BoolVar(&m.Overwrite, "overwrite", false, "Require version to replace")
		f.StringVar(&set, "frontmatter", "", "Metadata JSON object")
		f.StringVar(&m.Content, "content", "", "Initial content")
	case "doc patch":
		f.StringVar(&m.Section, "section-id", "", "Section ID from outline")
		f.StringVar(&m.Op, "op", "", "replace, append, insert_after")
		f.StringVar(&m.Content, "content", "", "Markdown text")
	case "doc frontmatter":
		f.StringVar(&set, "set", "", "JSON object of values to set")
		f.StringVar(&unset, "unset", "", "JSON string array of keys to remove")
	}
	if err := parse(f, args); err != nil {
		return m, err
	}
	present := map[string]bool{}
	f.Visit(func(a *flag.Flag) { present[a.Name] = true })
	bad := func() error {
		return errs.New("INVALID_ARGUMENT", "写操作参数缺失或 JSON 格式无效。", nil)
	}
	if m.Path == "" || name != "doc create" && m.Expected == "" || name == "doc patch" && (m.Section == "" || !present["content"]) {
		return m, bad()
	}
	if set != "" {
		if json.Unmarshal([]byte(set), &m.Set) != nil || m.Set == nil {
			return m, bad()
		}
	}
	if unset != "" {
		if json.Unmarshal([]byte(unset), &m.Unset) != nil || m.Unset == nil {
			return m, bad()
		}
	}
	if name == "doc frontmatter" && len(m.Set)+len(m.Unset) == 0 {
		return m, bad()
	}
	return m, nil
}
