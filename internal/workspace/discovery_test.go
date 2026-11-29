package workspace_test

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/workspace"
)

func TestDiscoveryKeepsOrdinaryDirectoriesAndFiltersOnlyHiddenItems(t *testing.T) {
	ctx := context.Background()
	state, err := appstate.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(t.TempDir(), ".mounted-root")
	if err = os.Mkdir(root, 0700); err != nil {
		t.Fatal(err)
	}
	s := workspace.New(state)
	if _, err = s.AddRoot(ctx, root); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"empty", "assets", "node_modules", "build", "dist", ".git", ".notes"} {
		if err = os.Mkdir(filepath.Join(root, name), 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"visible.MD", "other.MARKDOWN", ".secret.md", "image.png"} {
		if err = os.WriteFile(filepath.Join(root, name), []byte("text"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	entries, err := s.ListDir(ctx, root)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, e := range entries {
		names = append(names, e.Name)
	}
	want := []string{"assets", "build", "dist", "empty", "node_modules", "other.MARKDOWN", "visible.MD"}
	if !reflect.DeepEqual(names, want) {
		t.Fatalf("discovery = %v, want %v", names, want)
	}
	if _, err = state.ChangeConfig(ctx, func(c *appstate.Config) error { c.ShowHidden = true; return nil }); err != nil {
		t.Fatal(err)
	}
	entries, err = s.ListDir(ctx, root)
	if err != nil {
		t.Fatal(err)
	}
	hidden := 0
	for _, entry := range entries {
		if entry.Hidden {
			hidden++
		}
	}
	if hidden != 3 {
		t.Fatalf("hidden flag missing: %+v", entries)
	}
	cancelled, cancel := context.WithCancel(ctx)
	count := 0
	err = workspace.Walk(cancelled, os.DirFS(root), true, 0, func(_ string, _ fs.DirEntry) error { count++; cancel(); return nil })
	if !errors.Is(err, context.Canceled) || count != 1 {
		t.Fatalf("walk did not cancel: %d %v", count, err)
	}
}
