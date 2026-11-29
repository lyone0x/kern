//go:build windows

package workspace_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/workspace"
	"golang.org/x/sys/windows"
)

func TestWindowsHiddenAttributesAndPreference(t *testing.T) {
	ctx := context.Background()
	state, err := appstate.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	s := workspace.New(state)
	if _, err = s.AddRoot(ctx, root); err != nil {
		t.Fatal(err)
	}
	hidden := filepath.Join(root, "private.md")
	if err = os.WriteFile(hidden, []byte("needle"), 0600); err != nil {
		t.Fatal(err)
	}
	ptr, _ := windows.UTF16PtrFromString(hidden)
	if err = windows.SetFileAttributes(ptr, windows.FILE_ATTRIBUTE_HIDDEN); err != nil {
		t.Fatal(err)
	}
	entries, err := s.ListDir(ctx, root)
	if err != nil || len(entries) != 0 {
		t.Fatalf("default: %+v %v", entries, err)
	}
	if _, err = state.ChangeConfig(ctx, func(c *appstate.Config) error { c.ShowHidden = true; return nil }); err != nil {
		t.Fatal(err)
	}
	entries, err = s.ListDir(ctx, root)
	if err != nil || len(entries) != 1 || !entries[0].Hidden {
		t.Fatalf("show hidden: %+v %v", entries, err)
	}
	// Hiding a mounted root is not an authorization or visibility change.
	rootPtr, _ := windows.UTF16PtrFromString(root)
	if err = windows.SetFileAttributes(rootPtr, windows.FILE_ATTRIBUTE_HIDDEN); err != nil {
		t.Fatal(err)
	}
	if _, err = state.ChangeConfig(ctx, func(c *appstate.Config) error { c.ShowHidden = false; return nil }); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "visible.md"), []byte("body"), 0600); err != nil {
		t.Fatal(err)
	}
	entries, err = s.ListDir(ctx, root)
	if err != nil || len(entries) != 1 || entries[0].Name != "visible.md" {
		t.Fatalf("mounted root: %+v %v", entries, err)
	}
}
