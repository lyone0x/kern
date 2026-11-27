package cli

import (
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"os"
	"path/filepath"
	"testing"
)

func TestTypingDuringSnapshotTurnsCommitIntoProposal(t *testing.T) {
	s, e := appstate.New(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	root := t.TempDir()
	cfg := appstate.DefaultConfig()
	cfg.Roots = []string{root}
	s.UpdateConfig(t.Context(), cfg)
	a := agent.NewSession(s.Dir())
	r := Runner{Store: s, Online: true, Agent: a}
	p := filepath.Join(root, "draft.md")
	raw := []byte("# A\nbase\n")
	os.WriteFile(p, raw, 0600)
	v := document.Version(raw)
	first := true
	a.Ask = func(q agent.Probe) {
		kind := "dirty"
		if first {
			first = false
			kind = "active"
		}
		a.Answer(q.ID, agent.Human{Kind: kind, Version: v})
	}
	value, e := r.Dispatch(t.Context(), []string{"doc", "patch", "--path", p, "--section-id", "sec:A#1", "--op", "replace", "--expected-version", v, "--content", "late"})
	if e != nil || value.(map[string]any)["status"] != "staged" {
		t.Fatal(value, e)
	}
	b, _ := os.ReadFile(p)
	if string(b) != string(raw) {
		t.Fatal("disk changed", string(b))
	}
}
