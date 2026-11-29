package cli

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/platform"
)

func TestRestoredProposalRejectsChangedBaselineAndLostAuthority(t *testing.T) {
	dir := t.TempDir()
	store, e := appstate.New(dir)
	if e != nil {
		t.Fatal(e)
	}
	root, e := platform.Canonical(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	config := appstate.DefaultConfig()
	config.Roots = []string{root}
	if e = store.UpdateConfig(t.Context(), config); e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(root, "doc.md")
	before, after := []byte("# A\nold\n"), []byte("# A\nproposal\n")
	os.WriteFile(file, before, 0600)
	s := agent.NewSession(dir)
	a, e := s.Stage(t.Context(), agent.Record{Path: file, Before: document.Version(before), After: document.Version(after)}, before, after)
	if e != nil {
		t.Fatal(e)
	}
	r := Runner{Store: store, Online: true, Agent: agent.NewSession(dir)}
	merged, e := r.Merge(t.Context(), a.ID, document.Version(before), string(before)+"\nhuman\n")
	if e != nil || merged != "# A\nproposal\n\nhuman\n" {
		t.Fatalf("merge %q %v", merged, e)
	}
	newer := []byte("# A\nnew disk\n")
	os.WriteFile(file, newer, 0600)
	if _, e = r.Merge(t.Context(), a.ID, document.Version(newer), string(newer)); !codeIs(e, "CONFLICT") {
		t.Fatal("stale suggestion accepted", e)
	}
	os.WriteFile(file, before, 0600)
	config.Roots = nil
	store.UpdateConfig(t.Context(), config)
	if _, e = r.Merge(t.Context(), a.ID, document.Version(before), string(before)); !codeIs(e, "OUT_OF_WORKSPACE") {
		t.Fatal("task id granted authority", e)
	}
	if _, e = r.Agent.Patch(a.ID); e != nil {
		t.Fatal("failed review lost proposal", e)
	}
}
