package watcher

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/lyone0x/kern/internal/platform"
)

func waitChange(t *testing.T, changes <-chan FileChange, path string) FileChange {
	t.Helper()
	timeout := time.NewTimer(3 * time.Second)
	defer timeout.Stop()
	for {
		select {
		case change := <-changes:
			if change.Path == path {
				return change
			}
		case <-timeout.C:
			t.Fatal("no file change for", path)
			return FileChange{}
		}
	}
}
func TestCoalescingSelfWritesAndDeletion(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "note.md")
	if err := os.WriteFile(path, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	changes := make(chan FileChange, 32)
	w, err := New(Callbacks{File: func(change FileChange) { changes <- change }})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	ctx := context.Background()
	if err = w.SetRoots(ctx, []string{root}); err != nil {
		t.Fatal(err)
	}
	if err = w.SetFiles(ctx, []string{path}); err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"one", "two", "three"} {
		if err = os.WriteFile(path, []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	first := waitChange(t, changes, path)
	want, err := hashFile(path)
	if err != nil || first.NewVersion != want || first.Deleted {
		t.Fatalf("wrong final change: %v %v", first, err)
	}
	select {
	case extra := <-changes:
		t.Fatalf("not coalesced: %v", extra)
	case <-time.After(Debounce + 80*time.Millisecond):
	}
	// Register the encoded version before an atomic replacement, like Document.Save.
	other := filepath.Join(root, "hash.md")
	os.WriteFile(other, []byte("ours"), 0600)
	ours, _ := hashFile(other)
	w.MarkWrite(path, ours)
	if err = platform.AtomicWrite(context.Background(), path, []byte("ours"), 0600); err != nil {
		t.Fatal(err)
	}
	select {
	case change := <-changes:
		t.Fatalf("self write was not suppressed: %v", change)
	case <-time.After(Debounce + 100*time.Millisecond):
	}
	// An external write during the same TTL still reaches the editor when its hash differs.
	if err = os.WriteFile(path, []byte("external"), 0600); err != nil {
		t.Fatal(err)
	}
	if waitChange(t, changes, path).NewVersion == ours {
		t.Fatal("external write ignored")
	}
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if !waitChange(t, changes, path).Deleted {
		t.Fatal("deletion not reported")
	}
}
func TestDetachedFileFilteringAndWatchRelease(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "detached.md")
	other := filepath.Join(root, "unrelated.md")
	os.WriteFile(path, []byte("old"), 0600)
	changes := make(chan FileChange, 16)
	w, err := New(Callbacks{File: func(change FileChange) { changes <- change }})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if err = w.SetFiles(context.Background(), []string{path}); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(other, []byte("unrelated"), 0600)
	select {
	case change := <-changes:
		t.Fatalf("unrelated file leaked: %v", change)
	case <-time.After(Debounce + 80*time.Millisecond):
	}
	os.WriteFile(path, []byte("external"), 0600)
	waitChange(t, changes, path)
	if err = w.SetFiles(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	if len(w.fs.WatchList()) != 0 {
		t.Fatal("detached parent watch leaked", w.fs.WatchList())
	}
}
func TestNestedDirectoriesIgnoredPathsAndExpiry(t *testing.T) {
	root := t.TempDir()
	nested := filepath.Join(root, "folder")
	ignored := filepath.Join(root, "node_modules")
	os.Mkdir(nested, 0700)
	os.Mkdir(ignored, 0700)
	w, err := New(Callbacks{})
	if err != nil {
		t.Fatal(err)
	}
	defer w.Close()
	if err = w.SetRoots(context.Background(), []string{root}); err != nil {
		t.Fatal(err)
	}
	for _, path := range w.fs.WatchList() {
		if path == ignored {
			t.Fatal("ignored directory watched")
		}
	}
	w.MarkWrite("example.md", "sha256:own")
	if !w.selfWritten("example.md", "sha256:own", time.Now()) {
		t.Fatal("write not tracked")
	}
	if w.selfWritten("example.md", "sha256:own", time.Now().Add(SelfWriteTTL+time.Millisecond)) {
		t.Fatal("suppression did not expire")
	}
}
