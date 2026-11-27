package workspace_test

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/workspace"
)

func TestWorkspaceLifecycleAndBoundaries(t *testing.T) {
	ctx := context.Background()
	state, err := appstate.New(filepath.Join(t.TempDir(), "data"))
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	service := workspace.New(state)
	roots, err := service.AddRoot(ctx, root)
	if err != nil || len(roots) != 1 {
		t.Fatalf("add: %v %v", roots, err)
	}
	roots, err = service.AddRoot(ctx, root+string(filepath.Separator))
	if err != nil || len(roots) != 1 {
		t.Fatalf("duplicate: %v %v", roots, err)
	}
	for _, name := range []string{"note10.md", "note2.md", "note1.md"} {
		if _, err = service.CreateEntry(ctx, root, name, false); err != nil {
			t.Fatal(err)
		}
	}
	folder, err := service.CreateEntry(ctx, root, "folder", true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = service.CreateEntry(ctx, folder.Path, "nested.md", false); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "ignore.txt"), []byte("ignored"), 0600); err != nil {
		t.Fatal(err)
	}
	nodes, err := service.ListDir(ctx, root)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, n := range nodes {
		names = append(names, n.Name)
	}
	if !reflect.DeepEqual(names, []string{"folder", "note1.md", "note2.md", "note10.md"}) {
		t.Fatalf("not lazy or natural order: %v", names)
	}
	if _, err = service.CreateEntry(ctx, root, "../escape.md", false); err == nil {
		t.Fatal("accepted path traversal")
	}
	if _, err = service.CreateEntry(ctx, root, "note1.md", false); err == nil {
		t.Fatal("overwrote existing file")
	}
	if _, err = service.ListDir(ctx, t.TempDir()); err == nil {
		t.Fatal("listed outside workspace")
	}
	if _, err = service.RenameEntry(ctx, filepath.Join(root, "note1.md"), "note2.md"); err == nil {
		t.Fatal("overwrote rename target")
	}
	renamed, err := service.RenameEntry(ctx, folder.Path, "renamed")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(renamed.Path, "nested.md")); err != nil {
		t.Fatal("nested file lost", err)
	}
	if _, err = service.RenameEntry(ctx, root, "forbidden"); err == nil {
		t.Fatal("renamed mounted root")
	}
	if _, err = service.RemoveRoot(ctx, root); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(renamed.Path, "nested.md")); err != nil {
		t.Fatal("unmount removed content", err)
	}
	config, err := state.LoadConfig()
	if err != nil || len(config.Roots) != 0 {
		t.Fatalf("roots not persisted: %v %v", config, err)
	}
}
