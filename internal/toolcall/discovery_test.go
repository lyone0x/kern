package toolcall

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/search"
)

func TestListAndSearchUsePersistedVisibilityWithoutChangingAuthority(t *testing.T) {
	state, err := appstate.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	for _, name := range []string{"build/visible.MD", ".private/secret.markdown"} {
		p := filepath.Join(root, name)
		if err = os.MkdirAll(filepath.Dir(p), 0700); err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(p, []byte("# Title\n\nneedle\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = state.ChangeConfig(context.Background(), func(c *appstate.Config) error { c.Roots = []string{root}; return nil }); err != nil {
		t.Fatal(err)
	}
	r := testRunner(state)
	for _, show := range []bool{false, true, false} {
		if _, err = state.ChangeConfig(context.Background(), func(c *appstate.Config) error { c.ShowHidden = show; return nil }); err != nil {
			t.Fatal(err)
		}
		want := 1
		if show {
			want = 2
		}
		listed, err := r.Dispatch(t.Context(), []string{"files", "list"})
		if err != nil || len(listed.([]search.File)) != want {
			t.Fatalf("list show=%v: %+v %v", show, listed, err)
		}
		found, err := r.Dispatch(t.Context(), []string{"search", "--query", "needle", "--mode", "content"})
		if err != nil || len(found.(search.Results).Matches) != want {
			t.Fatalf("search show=%v: %+v %v", show, found, err)
		}
	}
	// Explicit authorized paths remain usable while discovery hides them.
	if _, err = r.Dispatch(t.Context(), []string{"doc", "read", "--path", filepath.Join(root, ".private", "secret.markdown")}); err != nil {
		t.Fatal(err)
	}
	if _, err = r.Dispatch(t.Context(), []string{"files", "list", "--root", t.TempDir()}); err == nil {
		t.Fatal("visibility widened authorization")
	}
}
