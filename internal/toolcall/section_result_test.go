package toolcall

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/markdown"
)

func TestPatchResultReturnsNewSectionAndVersion(t *testing.T) {
	store, err := appstate.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	cfg := appstate.DefaultConfig()
	cfg.Roots = []string{root}
	if err = store.UpdateConfig(t.Context(), cfg); err != nil {
		t.Fatal(err)
	}
	r := testRunner(store)
	path := filepath.Join(root, "rename.md")
	raw := []byte("# Parent\n## Old\nbody\n### Child\nkeep\n## Neighbor\nother\n")
	if err = os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	args := []string{"doc", "patch", "--path", path, "--section-id", "sec:Parent/Old#1", "--op", "rename", "--content", "New", "--expected-version", document.Version(raw)}
	result, err := r.Dispatch(t.Context(), args)
	if err != nil {
		t.Fatal(err)
	}
	data := result.(map[string]any)
	section := data["section"].(*markdown.Section)
	current, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if section.ID != "sec:Parent/New#1" || section.StartLine != 2 || section.EndLine != 5 || data["version"] != document.Version(current) || data["status"] != "applied" {
		t.Fatal(data, section)
	}
	if _, err = r.Dispatch(t.Context(), args); !codeIs(err, "CONFLICT") {
		t.Fatal(err)
	}
	if _, err = r.Dispatch(t.Context(), []string{"doc", "read", "--path", path, "--section-id", section.ID}); err != nil {
		t.Fatal(err)
	}
}
