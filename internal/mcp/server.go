// Package mcp exposes the public tools without owning filesystem authority.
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
	{"workspace_info", "workspace info", "Get authorized workspace roots.", nil},
	{"list_files", "files list", "List Markdown paths recursively unless depth is specified.", []field{f("root", "string"), f("subdir", "string"), f("depth", "integer")}},
	{"search", "search", "Search authorized filenames or disk text.", []field{req("query", "string"), choice("mode", false, "filename", "content"), f("root", "string"), f("limit", "integer")}},
	{"doc_outline", "doc outline", "Get frontmatter, heading IDs, line ranges and disk version.", []field{pathArg}},
	{"doc_read", "doc read", "Read heading+descendants or inclusive lines; omitted start/end defaults to 1/EOF, end clamps to EOF; continue via next_offset.", []field{pathArg, f("section_id", "string"), f("line_start", "integer"), f("line_end", "integer")}},
	{"doc_create", "doc create", "Create Markdown; overwrites require expected_version.", []field{pathArg, req("content", "string"), f("frontmatter", "object"), f("overwrite", "boolean"), f("expected_version", "string")}},
	{"doc_patch_section", "doc patch", "replace: whole heading+descendants (same-level heading required); replace_body/append: direct body; rename: title text only; insert_after: child after subtree.", []field{pathArg, req("section_id", "string"), choice("op", true, "replace", "replace_body", "rename", "append", "insert_after"), req("content", "string"), version}},
	{"doc_update_frontmatter", "doc frontmatter", "Set/unset top-level YAML keys while preserving body bytes.", []field{pathArg, f("set", "object"), f("unset", "array"), version}},
	{"doc_open_in_ui", "doc open", "Locate a document in Agent space unless human is requested.", []field{pathArg, f("section_id", "string"), choice("space", false, "agent", "human")}},
})

func withTaskArguments(items []tool) []tool {
	for i := range items {
		items[i].fields = append(items[i].fields, f("task_id", "string"))
	}
	return append(items,
		tool{"task_create", "task create", "Create a task; reuse its ID for related calls.", []field{req("name", "string")}},
		tool{"task_rename", "task rename", "Rename a task.", []field{req("task_id", "string"), req("name", "string")}},
		tool{"task_end", "task end", "End a task without resolving pending human review.", []field{req("task_id", "string")}},
		tool{"task_list", "task list", "List known tasks.", nil},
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
	if t.name == "doc_read" || t.name == "search" || t.name == "list_files" {
		props["offset"] = map[string]any{"type": "integer", "minimum": 0}
	}
	if t.name == "doc_read" {
		props["max_bytes"] = map[string]any{"type": "integer", "minimum": 64, "maximum": 65536}
	}
	if t.name == "list_files" {
		props["limit"] = map[string]any{"type": "integer", "minimum": 1, "maximum": 500}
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
	s := sdk.NewServer(&sdk.Implementation{Name: "kern", Version: version}, &sdk.ServerOptions{Instructions: `Kern edits authorized Windows Markdown through the running desktop. Start with workspace_info and stay within allowedRoots. Create one task with task_create, reuse task_id on related calls, and finish with task_end. Reads return disk content, never human drafts. Read doc_outline and use its section_id and version as expected_version before writing. applied is a disk edit; staged awaits human review and saving. Paused tasks or writes require the user to resume them; never bypass limits by changing task IDs or writing files directly. For title edits use doc_patch_section op=rename with title text; body and descendants stay byte-identical. replace requires the complete section including its same-level heading and all desired descendants; replace_body preserves the heading and descendants. v0.5.0 body-only replace callers must use replace_body. Applied patches return section with its new section_id and range; staged patches return proposed_section, whose ID is usable only after acceptance and saving. On conflicts, reread. After timeout or cancellation verify disk state before retrying: cancellation cannot undo a committed write. doc_read defaults to 16 KiB; offset and next_offset are UTF-8 byte offsets within the selected text, keep the same section/line arguments and check version between pages. line_start/line_end describe the selected interval; page_line_start/page_line_end describe this chunk and can split lines. selection_complete is true only for an entire unpaginated selection; assemble every page before whole-section replace. Nonpositive/reversed lines or start beyond EOF return INVALID_RANGE with total_lines. Lists default to 50 rows; use next_offset or narrow the query if source-truncated. Closing Kern stops access. doc_open_in_ui defaults to Agent space and preserves human focus unless human space is explicitly requested. Results use the same envelope in structuredContent and content text.`})
	for _, t := range tools {
		s.AddTool(&sdk.Tool{Name: t.name, Description: t.description, InputSchema: t.schema()}, func(ctx context.Context, q *sdk.CallToolRequest) (*sdk.CallToolResult, error) {
			v, e := callBounded(ctx, t, q.Params.Arguments, dispatch)
			if errors.Is(ctx.Err(), context.Canceled) {
				return result(nil, errs.New("CANCELLED", "请求已取消；已提交的修改不会自动撤回。", nil))
			}
			return result(v, e)
		})
	}
	return s
}
