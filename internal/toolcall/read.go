// Package toolcall implements desktop-backed tools. No caller
// supplied config or workspace root can grant access to a document.
package toolcall

import (
	"context"
	"encoding/json"
	"flag"
	"io"
	"path/filepath"

	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/markdown"
	"github.com/lyone0x/kern/internal/platform"
)

// Effective access is the intersection of mounted directories and the optional
// agent allow-list. An open tab never grants additional Agent access.
func roots(c appstate.Config) []string {
	out := []string{}
	seen := map[string]bool{}
	add := func(p string) {
		p = filepath.Clean(p)
		key := platform.Key(p)
		if !seen[key] {
			out = append(out, p)
			seen[key] = true
		}
	}
	for _, m := range c.Roots {
		if !filepath.IsAbs(m) {
			continue
		}
		if len(c.AgentAllowedRoots) == 0 {
			add(m)
			continue
		}
		for _, a := range c.AgentAllowedRoots {
			if !filepath.IsAbs(a) {
				continue
			}
			switch {
			case platform.Within(a, m):
				add(a)
			case platform.Within(m, a):
				add(m)
			}
		}
	}
	return out
}
func readCommand(c appstate.Config, args []string, mode string) (any, error) {
	return readCommandObserved(context.Background(), c, args, mode, nil)
}
func readCommandObserved(ctx context.Context, c appstate.Config, args []string, mode string, session *agent.Session) (data any, err error) {
	if len(args) < 2 {
		return nil, errs.New("UNSUPPORTED_COMMAND", "请指定 workspace info、doc outline 或 doc read。", nil)
	}
	cmd := args[0] + " " + args[1]
	fs := flag.NewFlagSet(cmd, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.Bool("json", true, "JSON output")
	var path, id string
	var start, end int
	switch cmd {
	case "workspace info":
	case "doc outline", "doc read":
		fs.StringVar(&path, "path", "", "Absolute Markdown path")
		if cmd == "doc read" {
			fs.StringVar(&id, "section-id", "", "Section ID from outline")
			fs.IntVar(&start, "line-start", 0, "First line (inclusive)")
			fs.IntVar(&end, "line-end", 0, "Last line (inclusive)")
		}
	default:
		return nil, errs.New("UNSUPPORTED_COMMAND", "不支持此命令。", cmd)
	}
	if err := fs.Parse(args[2:]); err != nil {
		return nil, errs.New("INVALID_ARGUMENT", "参数无效。", err.Error())
	}
	if fs.NArg() != 0 {
		return nil, errs.New("INVALID_ARGUMENT", "存在未识别的参数。", fs.Args())
	}
	allowed := roots(c)
	if cmd == "workspace info" {
		return map[string]any{"mode": mode, "roots": c.Roots, "allowedRoots": allowed}, nil
	}
	var hasStart, hasEnd bool
	fs.Visit(func(f *flag.Flag) {
		if f.Name == "line-start" {
			hasStart = true
		}
		if f.Name == "line-end" {
			hasEnd = true
		}
	})
	ranged := hasStart || hasEnd
	if ranged && id != "" {
		return nil, errs.New("INVALID_RANGE", "章节 ID 与行范围只能选择一种。", nil)
	}
	raw, err := readMarkdown(allowed, path)
	if err != nil {
		return nil, err
	}
	version := document.Version(raw)
	totalLines := markdown.LineCount(raw)
	if !hasStart {
		start = 1
	}
	if !hasEnd {
		end = totalLines
	}
	if ranged && (start < 1 || end < 1 || start > totalLines || end < start) {
		return nil, errs.New("INVALID_RANGE", "行号从 1 开始，起始行须在文档内且不能大于结束行；可省略任一端，结束行超过全文时自动收敛。", map[string]any{"line_start": start, "line_end": end, "total_lines": totalLines, "valid_start_min": 1, "valid_start_max": totalLines})
	}
	end = min(end, totalLines)
	dataMap := map[string]any{"version": version, "total_lines": totalLines}
	if session != nil {
		defer func() {
			if err == nil {
				session.ObserveContext(ctx, cmd, path, id, version)
			}
		}()
	}
	if cmd == "doc outline" || id != "" {
		idx, err := markdown.Parse(raw)
		if err != nil {
			return nil, err
		}
		if cmd == "doc outline" {
			if _, err := json.Marshal(idx.Frontmatter); err != nil {
				return nil, errs.New("INVALID_FRONTMATTER", "元数据无法表示为 JSON。", nil)
			}
			return map[string]any{"version": version, "frontmatter": idx.Frontmatter, "sections": idx.Sections}, nil
		}
		for _, section := range idx.Sections {
			if section.ID == id {
				start, end = section.StartLine, section.EndLine
				dataMap["section"] = section
				break
			}
		}
		raw, err = idx.ReadSection(id)
		if err != nil {
			return nil, err
		}
	} else if ranged {
		raw, err = markdown.ReadLines(raw, start, end)
		if err != nil {
			return nil, err
		}
	}
	dataMap["content"], dataMap["line_start"], dataMap["line_end"] = string(raw), start, end
	return dataMap, nil
}
