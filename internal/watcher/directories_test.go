package watcher

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRemovedParentAndNewNestedDirectory(t *testing.T) {
	root := t.TempDir()
	folder := filepath.Join(root, "nested")
	path := filepath.Join(folder, "note.md")
	if err := os.Mkdir(folder, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	changes := make(chan FileChange, 16)
	w, err := New(Callbacks{File: func(change FileChange) { changes <- change }})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if err = w.SetRoots(context.Background(), []string{root}); err != nil {
		t.Fatal(err)
	}
	if err = w.SetFiles(context.Background(), []string{path}); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(folder, folder+"-moved"); err != nil {
		t.Fatal(err)
	}
	if !waitChange(t, changes, path).Deleted {
		t.Fatal("deleted ancestor not propagated")
	}
	if err = os.Rename(folder+"-moved", folder); err != nil {
		t.Fatal(err)
	}
	if waitChange(t, changes, path).Deleted {
		t.Fatal("recreated ancestor not propagated")
	}
	// A new nested directory must become watched without reopening the workspace.
	added := filepath.Join(root, "added")
	if err = os.Mkdir(added, 0700); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		found := false
		for _, watch := range w.fs.WatchList() {
			if watch == added {
				found = true
			}
		}
		if found {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("new directory not watched")
		}
		time.Sleep(25 * time.Millisecond)
	}
}
