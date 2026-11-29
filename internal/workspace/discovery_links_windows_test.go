//go:build windows

package workspace_test

import (
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/workspace"
)

func TestDiscoveryRefusesDirectoryJunctionEscape(t *testing.T) {
	root, outside := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "outside.md"), []byte("private"), 0600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "ordinary-link")
	// Junctions do not require Developer Mode or symbolic-link privileges.
	if output, err := exec.Command("cmd.exe", "/d", "/c", "mklink", "/J", link, outside).CombinedOutput(); err != nil {
		t.Fatalf("junction fixture: %s %v", output, err)
	}
	defer os.Remove(link)
	for _, show := range []bool{false, true} {
		visited := []string{}
		err := workspace.WalkDirectory(t.Context(), root, root, show, 0, func(name string, e fs.DirEntry) error { visited = append(visited, name); return nil })
		if err != nil {
			t.Fatal(err)
		}
		if len(visited) != 0 {
			t.Fatal("junction was discovered", visited)
		}
		if err = workspace.WalkDirectory(t.Context(), root, link, show, 0, func(string, fs.DirEntry) error { t.Fatal("incremental scope escaped mount"); return nil }); err == nil {
			t.Fatal("accepted escaping refresh scope")
		}
	}
}
