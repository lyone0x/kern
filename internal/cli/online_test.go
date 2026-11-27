package cli

import (
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"os"
	"path/filepath"
	"testing"
)

func TestOnlineWriteIsolationAndUndo(t *testing.T) {
	for _, kind := range []string{"dirty", "active", "background", "unopened", "busy"} {
		t.Run(kind, func(t *testing.T) {
			store, e := appstate.New(t.TempDir())
			if e != nil {
				t.Fatal(e)
			}
			root := t.TempDir()
			c := appstate.DefaultConfig()
			c.Roots = []string{root}
			if e = store.UpdateConfig(t.Context(), c); e != nil {
				t.Fatal(e)
			}
			a := agent.NewSession(store.Dir())
			r := Runner{Store: store, Online: true, Agent: a}
			p := filepath.Join(root, "doc.md")
			raw := "\ufeff# A\r\noriginal\r\n# B\r\nuntouched\r\n"
			os.WriteFile(p, []byte(raw), 0600)
			v := document.Version([]byte(raw))
			state := kind
			a.Ask = func(probe agent.Probe) {
				data, _ := os.ReadFile(p)
				a.Answer(probe.ID, agent.Human{Kind: state, Version: document.Version(data)})
			}
			args := []string{"doc", "patch", "--path", p, "--section-id", "sec:A#1", "--op", "replace", "--content", "updated", "--expected-version", v}
			if e = a.SetPaused(t.Context(), true); e != nil {
				t.Fatal(e)
			}
			if _, e = r.Dispatch(t.Context(), args); !codeIs(e, "AGENT_PAUSED") {
				t.Fatal(e)
			}
			a.SetPaused(t.Context(), false)
			result, e := r.Dispatch(t.Context(), args)
			b, _ := os.ReadFile(p)
			if kind == "busy" {
				if !codeIs(e, "DRAFT_STATE_UNAVAILABLE") || string(b) != raw {
					t.Fatal(result, e)
				}
				return
			}
			if e != nil {
				t.Fatal(e)
			}
			data := result.(map[string]any)
			id := data["activityId"].(string)
			if kind == "dirty" {
				if data["status"] != "staged" || string(b) != raw {
					t.Fatal(data, string(b))
				}
				out, e := r.Merge(t.Context(), id, v, "# A\noriginal\n# B\nhuman\n")
				if e != nil || out != "# A\nupdated\n# B\nhuman\n" {
					t.Fatal(out, e)
				}
				_, e = r.Merge(t.Context(), id, v, "# A\nother\n# B\nuntouched\n")
				if !codeIs(e, "MERGE_CONFLICT") {
					t.Fatal(e)
				}
				if _, e = a.Patch(id); e != nil {
					t.Fatal("lost conflicting proposal")
				}
				return
			}
			if data["status"] != "applied" || string(b) == raw {
				t.Fatal(data)
			}
			state = "dirty"
			if e = r.Rollback(t.Context(), id); !codeIs(e, "CONFLICT") {
				t.Fatal(e)
			}
			state = "active"
			os.WriteFile(p, []byte("later"), 0600)
			if e = r.Rollback(t.Context(), id); !codeIs(e, "CONFLICT") {
				t.Fatal(e)
			}
			os.WriteFile(p, b, 0600)
			if e = r.Rollback(t.Context(), id); e != nil {
				t.Fatal(e)
			}
			after, _ := os.ReadFile(p)
			if string(after) != raw {
				t.Fatal(string(after))
			}
			if e = r.Rollback(t.Context(), id); !codeIs(e, "CONFLICT") {
				t.Fatal(e)
			}
		})
	}
}
