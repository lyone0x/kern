//go:build windows

package platform_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/platform"
	"golang.org/x/sys/windows"
)

func TestAtomicRetryRevalidatesBeforeReplacing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "note.md")
	if err := os.WriteFile(path, []byte("external"), 0600); err != nil {
		t.Fatal(err)
	}
	conflict := errors.New("version changed")
	calls := 0
	err := platform.AtomicWriteChecked(t.Context(), path, []byte("stale"), 0600, func() error {
		calls++
		if calls == 1 {
			return windows.ERROR_SHARING_VIOLATION
		}
		return conflict
	}, false)
	if !errors.Is(err, conflict) || calls != 2 {
		t.Fatalf("check not repeated on retry: %d %v", calls, err)
	}
	raw, _ := os.ReadFile(path)
	if string(raw) != "external" {
		t.Fatalf("file replaced: %q", raw)
	}
	files, _ := os.ReadDir(filepath.Dir(path))
	if len(files) != 1 {
		t.Fatalf("leaked temp: %v", files)
	}
}

func TestAtomicCreateDoesNotReplaceRacedInFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "note.md")
	err := platform.AtomicWriteChecked(t.Context(), path, []byte("ours"), 0600, func() error {
		return os.WriteFile(path, []byte("creator won"), 0600)
	}, true)
	if err == nil {
		t.Fatal("creation replaced existing target")
	}
	raw, _ := os.ReadFile(path)
	if string(raw) != "creator won" {
		t.Fatalf("file replaced: %q", raw)
	}
}
