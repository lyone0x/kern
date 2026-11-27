package platform_test

import (
	"context"
	"github.com/lyone0x/kern/internal/platform"
	"os"
	"path/filepath"
	"testing"
)

func TestAtomicFailureCleansTemporaryFileAndLeavesTarget(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "existing-directory")
	if err := os.Mkdir(target, 0700); err != nil {
		t.Fatal(err)
	}
	sentinel := filepath.Join(target, "keep.md")
	if err := os.WriteFile(sentinel, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := platform.AtomicWrite(context.Background(), target, []byte("replacement"), 0600); err == nil {
		t.Fatal("directory replacement must fail")
	}
	raw, err := os.ReadFile(sentinel)
	if err != nil || string(raw) != "original" {
		t.Fatalf("target damaged: %q %v", raw, err)
	}
	leftovers, err := filepath.Glob(filepath.Join(root, ".kern.tmp.*"))
	if err != nil || len(leftovers) != 0 {
		t.Fatalf("temporary files left: %v %v", leftovers, err)
	}
}

func TestCancelledAtomicWriteDoesNotChangeTarget(t *testing.T) {
	path := filepath.Join(t.TempDir(), "original.md")
	if err := os.WriteFile(path, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := platform.AtomicWrite(ctx, path, []byte("replacement"), 0600); err == nil {
		t.Fatal("cancelled write succeeded")
	}
	raw, err := os.ReadFile(path)
	if err != nil || string(raw) != "original" {
		t.Fatalf("target damaged: %q %v", raw, err)
	}
}
