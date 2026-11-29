// Package mcp translates the public tools to argument vectors. It has no
// filesystem authority and never decides whether it may run offline.
package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/lyone0x/kern/internal/errs"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

type Dispatch func(context.Context, []string) (any, error)
type field struct {
	name, kind string
	required   bool
	choices    []string
}

func f(name, kind string) field   { return field{name: name, kind: kind} }
func req(name, kind string) field { return field{name: name, kind: kind, required: true} }
func choice(name string, required bool, choices ...string) field {
	return field{name, "string", required, choices}
}

type tool struct {
	name, command, description string
	fields                     []field
}

var pathArg = req("path", "string")
var version = req("expected_version", "string")
var tools = withTaskArguments([]tool{
	{"workspace_info", "workspace info", "Get the authorized roots and the current online/offline mode.", nil},
	{"list_files", "files list", "List Markdown paths. Depth zero includes all levels.", []field{f("root", "string"), f("subdir", "string"), f("depth", "integer")}},
	{"search", "search", "Search filenames or disk contents within authorized roots.", []field{req("query", "string"), choice("mode", false, "filename", "content"), f("root", "string"), f("limit", "integer")}},
	{"doc_outline", "doc outline", "Read frontmatter, heading IDs, line ranges and the current disk version.", []field{pathArg}},
	{"doc_read", "doc read", "Read disk text, optionally by section or inclusive line range. Never returns a private draft.", []field{pathArg, f("section_id", "string"), f("line_start", "integer"), f("line_end", "integer")}},
	{"doc_create", "doc create", "Create a Markdown document. Replacing an existing file requires overwrite and its expected_version.", []field{pathArg, req("content", "string"), f("frontmatter", "object"), f("overwrite", "boolean"), f("expected_version", "string")}},
	{"doc_patch_section", "doc patch", "Apply a versioned section change. A staged result is a proposal, not a disk write.", []field{pathArg, req("section_id", "string"), choice("op", true, "replace", "append", "insert_after"), req("content", "string"), version}},
	{"doc_update_frontmatter", "doc frontmatter", "Set or remove top-level YAML keys without rewriting the body. Supply set and/or unset.", []field{pathArg, f("set", "object"), f("unset", "array"), version}},
	{"doc_open_in_ui", "doc open", "Locate a document in the running desktop. Defaults to the Agent space; human space must be requested explicitly.", []field{pathArg, f("section_id", "string"), choice("space", false, "agent", "human")}},
})

func withTaskArguments(items []tool) []tool {
	for i := range items {
		items[i].fields = append(items[i].fields, f("task_id", "string"))
	}
	return append(items,
		tool{"task_create", "task create", "Create a named task for one goal. Reuse the returned ID across related calls.", []field{req("name", "string")}},
		tool{"task_rename", "task rename", "Rename an existing task without changing its identity.", []field{req("task_id", "string"), req("name", "string")}},
		tool{"task_end", "task end", "Signal that the Agent finished this goal. Pending human review remains pending.", []field{req("task_id", "string")}},
		tool{"task_list", "task list", "List known tasks to recover an ID; no file authority is granted.", nil},
	)
}

func (t tool) schema() any {
	props := map[string]any{}
	required := []string{}
	for _, f := range t.fields {
		p := map[string]any{"type": f.kind}
		if len(f.choices) > 0 {
			p["enum"] = f.choices
		}
		if f.kind == "array" {
			p["items"] = map[string]string{"type": "string"}
		}
		props[f.name] = p
		if f.required {
			required = append(required, f.name)
		}
	}
	return map[string]any{"type": "object", "properties": props, "required": required, "additionalProperties": false}
}

// Preserve JSON values verbatim (including metadata integers above 2^53).
// Only declared option names are emitted; data is never evaluated by a shell.
func (t tool) argv(raw json.RawMessage) ([]string, error) {
	args := strings.Fields(t.command)
	values := map[string]json.RawMessage{}
	if len(raw) > 0 && (json.Unmarshal(raw, &values) != nil || values == nil) {
		return nil, fmt.Errorf("arguments must be an object")
	}
	for _, f := range t.fields {
		v, ok := values[f.name]
		if !ok {
			if f.required {
				return nil, fmt.Errorf("missing %s", f.name)
			}
			continue
		}
		delete(values, f.name)
		var scalar string
		valid := string(v) != "null"
		switch f.kind {
		case "string":
			valid = valid && json.Unmarshal(v, &scalar) == nil && (len(f.choices) == 0 || slices.Contains(f.choices, scalar))
		case "integer":
			var n int
			valid = valid && json.Unmarshal(v, &n) == nil
			scalar = strconv.Itoa(n)
		case "boolean":
			valid = string(v) == "true" || string(v) == "false"
			scalar = string(v)
		case "object":
			valid = len(v) > 0 && v[0] == '{'
			scalar = string(v)
		case "array":
			var items []json.RawMessage
			valid = valid && json.Unmarshal(v, &items) == nil
			for _, item := range items {
				if len(item) == 0 || item[0] != '"' {
					valid = false
				}
			}
			scalar = string(v)
		}
		if !valid {
			return nil, fmt.Errorf("invalid %s (%s)", f.name, f.kind)
		}
		args = append(args, "--"+strings.ReplaceAll(f.name, "_", "-")+"="+scalar)
	}
	for name := range values {
		return nil, fmt.Errorf("unknown argument: %s", name)
	}
	return args, nil
}
func result(value any, err error) (*sdk.CallToolResult, error) {
	reply := map[string]any{"ok": true, "data": value}
	if err != nil {
		reply = map[string]any{"ok": false, "error": json.RawMessage(errs.Marshal(err))}
	}
	b, e := json.Marshal(reply)
	if e != nil {
		return nil, e
	}
	return &sdk.CallToolResult{IsError: err != nil, StructuredContent: json.RawMessage(b), Content: []sdk.Content{&sdk.TextContent{Text: string(b)}}}, nil
}
func New(dispatch Dispatch, version string) *sdk.Server {
	s := sdk.NewServer(&sdk.Implementation{Name: "kern", Version: version}, &sdk.ServerOptions{Instructions: `Kern manages local Markdown notes on Windows. Start with workspace_info and stay within allowedRoots; if empty, ask the user to add a folder in Kern. For each goal, call task_create with a concise name, then include its task_id in all related reads, searches and writes across CLI or MCP calls. Reuse the ID for the same goal; task_rename changes its name and task_end explicitly marks your work finished. A staged proposal still needs human review after task_end. task_list helps recover an existing ID; calls without task_id remain compatible as ungrouped activity. Reads and search return disk content, never human drafts. Find the document, read doc_outline and the needed section, then use its exact section_id and fresh version as expected_version for a minimal edit. A mutation with status applied is committed; staged is only a proposal awaiting human review, and acceptance first merges into their draft. CONFLICT or SECTION_NOT_FOUND requires a fresh read; AGENT_PAUSED (global) or TASK_PAUSED (this task) requires the user to resume the applicable write control; reads/search continue. Keep the task ID rather than bypassing the pause with a new task. Tasks, pauses and proposals survive restarts; an interrupted task resumes only on explicit ID reuse, and recovery never replays a write. HISTORY_FULL, SNAPSHOTS_FULL, STAGING_FULL or TASKS_FULL requires handling pending proposals, ending finished tasks or user archival, not deleting state or changing IDs to bypass a limit. TASK_STATE_FAILED or STAGING_CORRUPT requires repair through Kern. After timeout, cancellation, disconnection or AUDIT_PENDING, check the disk version before retrying: cancellation cannot undo a committed write. Never bypass protection by writing files directly or switching configurations. Tools automatically route online/offline on every call. Ordinary calls preserve human focus and tabs; doc_open_in_ui defaults to Agent space, and human space requires an explicit user request. GUI_REQUIRED means the user must start Kern. Use the schemas from tools/list; results contain the same JSON envelope in structuredContent and content text.`})
	for _, t := range tools {
		s.AddTool(&sdk.Tool{Name: t.name, Description: t.description, InputSchema: t.schema()}, func(ctx context.Context, q *sdk.CallToolRequest) (*sdk.CallToolResult, error) {
			args, e := t.argv(q.Params.Arguments)
			if e != nil {
				return result(nil, errs.New("INVALID_ARGUMENT", "工具参数无效。", e.Error()))
			}
			v, e := dispatch(ctx, args)
			if errors.Is(ctx.Err(), context.Canceled) {
				return result(nil, errs.New("CANCELLED", "请求已取消；已提交的修改不会自动撤回。", nil))
			}
			return result(v, e)
		})
	}
	return s
}
func Serve(ctx context.Context, dispatch Dispatch, version string) error {
	return New(dispatch, version).Run(ctx, &sdk.StdioTransport{})
}
