package cli

import (
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"os"
	"path/filepath"
	"testing"
)

func TestObserveIsScopedAndDoesNotActivateHumanUnlessExplicit(t *testing.T) {
	s, _ := appstate.New(t.TempDir())
	root := t.TempDir()
	c := appstate.DefaultConfig()
	c.Roots = []string{root}
	s.UpdateConfig(t.Context(), c)
	p := filepath.Join(root, "one.md")
	os.WriteFile(p, []byte("# A\nbody\n## B\nsecond\n"), 0600)
	a := agent.NewSession(s.Dir())
	r := Runner{Store: s, Online: true, Agent: a}
	line := 0
	r.HumanOpen = func(_ string, l int) error { line = l; return nil }
	args := []string{"doc", "open", "--path", p, "--section-id", "sec:A/B#1"}
	v, e := r.Dispatch(t.Context(), args)
	if e != nil || line != 0 {
		t.Fatal(e, line)
	}
	view, e := r.InspectActivity(t.Context(), v.(map[string]any)["activityId"].(string))
	if e != nil || view.Start != 3 {
		t.Fatal(view, e)
	}
	_, e = r.Dispatch(t.Context(), append(args, "--space", "human"))
	if e != nil || line != 3 {
		t.Fatal(e, line)
	}
	c.Roots = nil
	s.UpdateConfig(t.Context(), c)
	if _, e = r.InspectActivity(t.Context(), v.(map[string]any)["activityId"].(string)); !codeIs(e, "OUT_OF_WORKSPACE") {
		t.Fatal(e)
	}
	r.Online = false
	if _, e = r.Dispatch(t.Context(), args); !codeIs(e, "GUI_REQUIRED") {
		t.Fatal(e)
	}
}
