package search

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

func TestVisibilityChangesCancelStaleDiscovery(t *testing.T) {
	root := t.TempDir()
	for n := 0; n < 600; n++ {
		writeNote(t, filepath.Join(root, ".private", fmt.Sprintf("note-%d.md", n)), "needle")
	}
	writeNote(t, filepath.Join(root, "visible.md"), "visible")
	index := NewIndex(nil)
	defer index.Close()
	if err := index.SetRoots([]string{root}); err != nil {
		t.Fatal(err)
	}
	for n := 0; n < 30; n++ {
		index.SetShowHidden(n%2 == 0)
	}
	index.SetShowHidden(false)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	files, err := index.QuickOpen(ctx, "")
	if err != nil || len(files) != 1 || files[0].Name != "visible.md" {
		t.Fatalf("stale discovery became visible: %+v %v", files, err)
	}
	index.SetRoots(nil)
	files, err = index.QuickOpen(ctx, "")
	if err != nil || len(files) != 0 {
		t.Fatalf("cancelled mount was republished: %+v %v", files, err)
	}
}

func TestHiddenDiscoveryAndOpenDocumentException(t *testing.T) {
	root := t.TempDir()
	visible := filepath.Join(root, "node_modules", "visible.md")
	hidden := filepath.Join(root, ".folder", "hidden.md")
	writeNote(t, visible, "needle visible")
	writeNote(t, hidden, "needle hidden")
	index := NewIndex(nil)
	defer index.Close()
	ctx := context.Background()
	if err := index.SetRoots([]string{root}); err != nil {
		t.Fatal(err)
	}
	files, err := index.QuickOpen(ctx, "")
	if err != nil || len(files) != 1 || files[0].Path != visible {
		t.Fatalf("default: %v %v", files, err)
	}
	index.SetShowHidden(true)
	files, err = index.QuickOpen(ctx, "")
	if err != nil || len(files) != 2 {
		t.Fatalf("show hidden: %v %v", files, err)
	}
	index.SetShowHidden(false)
	index.SetExtras([]string{hidden})
	files, err = index.QuickOpen(ctx, "")
	if err != nil || len(files) != 2 {
		t.Fatalf("explicit opened file: %v %v", files, err)
	}
	search := Searcher{Index: index}
	hits, err := search.SearchText(ctx, "needle", Options{OpenDocuments: []OpenDocument{{"open", hidden, "hidden.md", "needle draft"}}})
	if err != nil || len(hits.Matches) != 2 {
		t.Fatalf("draft search: %+v %v", hits, err)
	}
	index.SetExtras(nil)
	index.SetRecent([]string{hidden})
	files, err = index.QuickOpen(ctx, "")
	if err != nil || len(files) != 1 {
		t.Fatalf("recent hidden bypassed preference: %v %v", files, err)
	}
	// Incremental events rooted inside a hidden ancestor cannot bring it back.
	index.Refresh([]string{filepath.Dir(hidden)})
	files, err = index.QuickOpen(ctx, "")
	if err != nil || len(files) != 1 {
		t.Fatalf("hidden subtree refresh: %v %v", files, err)
	}
}
