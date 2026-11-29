package mcp

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestTypedMappingPreservesTextAndJSON(t *testing.T) {
	for _, tc := range []struct {
		name, raw string
		want      []string
	}{
		{"doc_create", `{"path":"C:/Notes/A.md","content":"--overwrite\n你好","frontmatter":{"n":9007199254740993},"overwrite":false}`, []string{"doc", "create", "--path=C:/Notes/A.md", "--content=--overwrite\n你好", "--frontmatter={\"n\":9007199254740993}", "--overwrite=false"}},
		{"doc_read", `{"path":"p","line_end":2,"line_start":1}`, []string{"doc", "read", "--path=p", "--line-start=1", "--line-end=2"}},
		{"workspace_info", ``, []string{"workspace", "info"}},
		{"doc_read", `{"path":"p","task_id":"task"}`, []string{"doc", "read", "--path=p", "--task-id=task"}},
		{"task_create", `{"name":"整理章节"}`, []string{"task", "create", "--name=整理章节"}},
		{"task_rename", `{"task_id":"task","name":"引用"}`, []string{"task", "rename", "--task-id=task", "--name=引用"}},
		{"task_end", `{"task_id":"task"}`, []string{"task", "end", "--task-id=task"}},
		{"task_list", `{}`, []string{"task", "list"}},
		{"doc_update_frontmatter", `{"path":"a","expected_version":"v","unset":["x",null]}`, nil},
		{"doc_patch_section", `{"path":"p","section_id":"a","content":"","op":"other","expected_version":"v"}`, nil},
		{"doc_read", `{"path":"p","roots":["x"]}`, nil}, {"search", `{"query":"x","limit":true}`, nil}, {"doc_create", `{"path":"p"}`, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			i := slices.IndexFunc(tools, func(s tool) bool { return s.name == tc.name })
			args, e := tools[i].argv(json.RawMessage(tc.raw))
			if (e != nil) != (tc.want == nil) || !slices.Equal(args, tc.want) {
				t.Fatal(args, e)
			}
		})
	}
}
func TestSDKClientCancelOnlyItsCall(t *testing.T) {
	start, stopped := make(chan struct{}), make(chan struct{})
	server := New(func(ctx context.Context, args []string) (any, error) {
		if args[0] == "search" {
			close(start)
			<-ctx.Done()
			close(stopped)
			return nil, ctx.Err()
		}
		return true, nil
	}, "test")
	st, ct := sdk.NewInMemoryTransports()
	ss, e := server.Connect(t.Context(), st, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer ss.Close()
	client := sdk.NewClient(&sdk.Implementation{Name: "test", Version: "1"}, nil)
	cs, e := client.Connect(t.Context(), ct, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer cs.Close()
	for _, guidance := range []string{"workspace_info", "allowedRoots", "expected_version", "staged", "cancellation cannot undo", "task_create", "task_id", "task_end"} {
		if !strings.Contains(cs.InitializeResult().Instructions, guidance) {
			t.Fatalf("MCP-only clients did not receive guidance about %q", guidance)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	returned := make(chan struct{})
	go func() {
		defer close(returned)
		cs.CallTool(ctx, &sdk.CallToolParams{Name: "search", Arguments: map[string]any{"query": "q"}})
	}()
	select {
	case <-start:
	case <-time.After(time.Second):
		t.Fatal("not dispatched")
	}
	cancel()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("cancel did not reach handler")
	}
	<-returned
	r, e := cs.CallTool(t.Context(), &sdk.CallToolParams{Name: "workspace_info"})
	if e != nil || r.IsError {
		t.Fatal(r, e)
	}
}
