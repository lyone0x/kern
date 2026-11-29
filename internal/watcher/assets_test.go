package watcher

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/lyone0x/kern/internal/platform"
)

func TestHiddenLoadedImageUpdatesWithoutRefreshingDocument(t *testing.T) {
	root := t.TempDir()
	doc := filepath.Join(root, "note.md")
	image := filepath.Join(root, ".assets", "image.svg")
	if err := os.Mkdir(filepath.Dir(image), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(doc, []byte("image"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(image, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	assets := make(chan []string, 8)
	files := make(chan FileChange, 8)
	w, err := New(Callbacks{Assets: func(docs []string) { assets <- docs }, File: func(c FileChange) { files <- c }})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	// A detached document's explicit loaded resource must work too.
	if err = w.SetFiles(t.Context(), []string{doc}); err != nil {
		t.Fatal(err)
	}
	if err = w.TrackAsset(t.Context(), doc, image); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(image, []byte("new"), 0600); err != nil {
		t.Fatal(err)
	}
	select {
	case docs := <-assets:
		if len(docs) != 1 || docs[0] != platform.Key(doc) {
			t.Fatal(docs)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("image change lost")
	}
	select {
	case <-files:
		t.Fatal("image replacement reloaded document text")
	default:
	}
	if err = w.SetFiles(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	if len(w.fs.WatchList()) != 0 {
		t.Fatal("closed document kept asset watchers", w.fs.WatchList())
	}
}
