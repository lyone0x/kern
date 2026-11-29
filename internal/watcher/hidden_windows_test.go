//go:build windows

package watcher

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestAttributeChangeRefreshesTreeAndHiddenOpenFiles(t *testing.T) {
	root := t.TempDir()
	folder := filepath.Join(root, "build")
	if err := os.Mkdir(folder, 0700); err != nil {
		t.Fatal(err)
	}
	note := filepath.Join(folder, "note.md")
	if err := os.WriteFile(note, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	trees := make(chan TreeChange, 32)
	files := make(chan FileChange, 32)
	w, err := New(Callbacks{Tree: func(c TreeChange) { trees <- c }, File: func(c FileChange) { files <- c }})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if err = w.SetRoots(t.Context(), []string{root}); err != nil {
		t.Fatal(err)
	}
	if err = w.SetFiles(t.Context(), []string{note}); err != nil {
		t.Fatal(err)
	}
	ptr, _ := windows.UTF16PtrFromString(folder)
	if err = windows.SetFileAttributes(ptr, windows.FILE_ATTRIBUTE_HIDDEN); err != nil {
		t.Fatal(err)
	}
	select {
	case <-trees:
	case <-time.After(3 * time.Second):
		t.Fatal("attribute-only change did not invalidate tree")
	}
	if err = w.SetShowHidden(context.Background(), false); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(note, []byte("hidden but open"), 0600); err != nil {
		t.Fatal(err)
	}
	waitChange(t, files, note)
	if err = windows.SetFileAttributes(ptr, windows.FILE_ATTRIBUTE_NORMAL); err != nil {
		t.Fatal(err)
	}
	select {
	case <-trees:
	case <-time.After(3 * time.Second):
		t.Fatal("unhide not reported")
	}
}
