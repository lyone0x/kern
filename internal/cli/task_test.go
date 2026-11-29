package cli

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/platform"
)

func TestTaskDispatchPreservesLiteralFlagsAndOfflineAssociation(t *testing.T) {
	root, e := platform.Canonical(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	store, e := appstate.New(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	cfg := appstate.DefaultConfig()
	cfg.Roots = []string{root}
	if e = store.UpdateConfig(context.Background(), cfg); e != nil {
		t.Fatal(e)
	}
	r := Runner{Store: store}
	ctx := context.Background()
	result, e := r.Dispatch(ctx, []string{"task", "create", "--name", "整理文档"})
	if e != nil {
		t.Fatal(e)
	}
	task := result.(agent.Task)
	p := filepath.Join(root, "literal.md")
	_, e = r.Dispatch(ctx, []string{"doc", "create", "--path", p, "--content", "--task-id", "--task-id", task.ID})
	if e != nil {
		t.Fatal(e)
	}
	raw, _ := os.ReadFile(p)
	if string(raw) != "--task-id" {
		t.Fatalf("literal content changed: %s", raw)
	}
	_, e = r.Dispatch(ctx, []string{"doc", "read", "--path", p, "--task-id=" + task.ID})
	if e != nil {
		t.Fatal(e)
	}
	s := agent.NewSession(store.Dir())
	state, e := s.State()
	if e != nil {
		t.Fatal(e)
	}
	if len(state.Activities) != 2 {
		t.Fatalf("%+v", state)
	}
	for _, a := range state.Activities {
		if a.TaskID != task.ID {
			t.Fatalf("ungrouped: %+v", a)
		}
	}
	_, e = r.Dispatch(ctx, []string{"task", "end", "--task-id", task.ID})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = r.Dispatch(ctx, []string{"doc", "read", "--path", p, "--task-id", task.ID}); !codeIs(e, "TASK_COMPLETED") {
		t.Fatalf("%v", e)
	}
	if _, e = r.Dispatch(ctx, []string{"doc", "read", "--path", p}); e != nil {
		t.Fatal(e)
	}
}
