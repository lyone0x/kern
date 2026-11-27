package search

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

func writeNote(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}
func TestQuickOpenMultipleRootsAndRefresh(t *testing.T) {
	a, b := t.TempDir(), t.TempDir()
	first := filepath.Join(a, "architecture.md")
	second := filepath.Join(b, "设计方案.markdown")
	writeNote(t, first, "# Architecture")
	writeNote(t, second, "# Design")
	writeNote(t, filepath.Join(a, "node_modules", "hidden.md"), "ignored")
	index := NewIndex(nil)
	defer index.Close()
	if err := index.SetRoots([]string{a, b}); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	found, err := index.QuickOpen(ctx, "arcmd")
	if err != nil || len(found) != 1 || found[0].Path != first {
		t.Fatalf("fuzzy results: %v %v", found, err)
	}
	found, err = index.QuickOpen(ctx, "设计")
	if err != nil || len(found) != 1 || found[0].Path != second {
		t.Fatalf("CJK results: %v %v", found, err)
	}
	found, _ = index.QuickOpen(ctx, "")
	if len(found) != 2 {
		t.Fatalf("ignored directory leaked: %v", found)
	}
	renamed := filepath.Join(a, "moved.md")
	if err = os.Rename(first, renamed); err != nil {
		t.Fatal(err)
	}
	index.Refresh([]string{a})
	found, _ = index.QuickOpen(ctx, "architecture")
	if len(found) != 0 {
		t.Fatal("old path remained", found)
	}
	found, _ = index.QuickOpen(ctx, "moved")
	if len(found) != 1 {
		t.Fatal("new path missing", found)
	}
	if err = index.SetRoots([]string{b}); err != nil {
		t.Fatal(err)
	}
	found, _ = index.QuickOpen(ctx, "")
	if len(found) != 1 || found[0].Path != second {
		t.Fatal("unmounted root remained", found)
	}
	index.SetExtras([]string{renamed})
	found, _ = index.QuickOpen(ctx, "moved")
	if len(found) != 1 {
		t.Fatal("recent path missing", found)
	}
}
func TestTextDraftOverridesDiskAndBounds(t *testing.T) {
	root, other := t.TempDir(), t.TempDir()
	path := filepath.Join(root, "one.md")
	detached := filepath.Join(other, "detached.md")
	writeNote(t, path, "disk-only\nneedle on disk\n")
	writeNote(t, filepath.Join(root, "two.md"), "prefix\r\n"+strings.Repeat("长", 200)+" NEEDLE 片段\r\n")
	writeNote(t, filepath.Join(root, "binary.md"), "needle\x00binary")
	writeNote(t, filepath.Join(root, "large.md"), strings.Repeat("x", MaxFileBytes+1)+"needle")
	index := NewIndex(nil)
	defer index.Close()
	if err := index.SetRoots([]string{root}); err != nil {
		t.Fatal(err)
	}
	search := Searcher{Index: index}
	opts := Options{OpenDocuments: []OpenDocument{{"open", path, "one.md", "local-only\nneedle in current draft"}, {"detached", detached, "detached.md", "needle outside roots"}, {"untitled", "", "未命名.md", "needle unsaved"}}}
	results, err := search.SearchText(context.Background(), "NEEDLE", opts)
	if err != nil {
		t.Fatal(err)
	}
	if len(results.Matches) != 4 || results.Skipped != 2 {
		t.Fatalf("wrong search: %+v", results)
	}
	for _, match := range results.Matches {
		if match.DocumentID == "open" && match.Preview != "needle in current draft" {
			t.Fatal("disk overrode draft", match)
		}
		if match.FileName == "two.md" && (match.LineNumber != 2 || !strings.Contains(match.Preview, "NEEDLE") || utf8.RuneCountInString(match.Preview) > 160) {
			t.Fatal("context clipping", match)
		}
	}
	results, err = search.SearchText(context.Background(), "disk-only", opts)
	if err != nil || len(results.Matches) != 0 {
		t.Fatal("stale disk result", results, err)
	}
	writeNote(t, filepath.Join(root, "many.md"), strings.Repeat("needle\n", 600))
	index.Refresh([]string{root})
	results, err = search.SearchText(context.Background(), "needle", Options{})
	if err != nil || len(results.Matches) != 500 || !results.Truncated {
		t.Fatal("limit not enforced", len(results.Matches), results.Truncated, err)
	}
}
func TestCancellationDoesNotCancelNewRequest(t *testing.T) {
	index := NewIndex(nil)
	defer index.Close()
	search := Searcher{Index: index}
	old, endOld := search.begin(context.Background(), "old")
	defer endOld()
	current, endCurrent := search.begin(context.Background(), "new")
	defer endCurrent()
	if !errors.Is(old.Err(), context.Canceled) {
		t.Fatal("old request still active")
	}
	search.Cancel("old")
	if current.Err() != nil {
		t.Fatal("old cancellation stopped new request")
	}
	search.Cancel("new")
	if !errors.Is(current.Err(), context.Canceled) {
		t.Fatal("explicit cancellation ignored")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := search.SearchText(ctx, "needle", Options{}); !errors.Is(err, context.Canceled) {
		t.Fatal("cancelled search ran", err)
	}
}
func BenchmarkQuickOpen10000(b *testing.B) {
	index := NewIndex(nil)
	defer index.Close()
	for n := 0; n < 10000; n++ {
		index.files = append(index.files, File{Path: fmt.Sprintf("D:/Notes/project-%d/architecture.md", n), Name: "architecture.md", RootPath: "D:/Notes"})
	}
	ctx := context.Background()
	b.ResetTimer()
	for b.Loop() {
		found, err := index.QuickOpen(ctx, "arch")
		if err != nil || len(found) != 50 {
			b.Fatal(err, len(found))
		}
	}
}

// A first page is from the same verified scan as the eventual result. It is
// usable even if the user cancels before remaining files have been scanned.
func TestFirstPageCanCancelWithoutReturningStaleDisk(t *testing.T) {
	index := NewIndex(nil)
	defer index.Close()
	dir := t.TempDir()
	p := filepath.Join(dir, "doc.md")
	writeNote(t, p, "needle on disk")
	if e := index.SetRoots([]string{dir}); e != nil {
		t.Fatal(e)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	seen := false
	s := Searcher{Index: index, FirstPage: func(id string, m []Match) {
		if seen || id != "q1" || len(m) != 1 || m[0].Preview != "needle only in draft" {
			t.Fatalf("wrong early page: %s %+v", id, m)
		}
		seen = true
		cancel()
	}}
	_, e := s.SearchText(ctx, "needle", Options{RequestID: "q1", OpenDocuments: []OpenDocument{{"draft", p, "doc.md", "needle only in draft"}}})
	if !seen || !errors.Is(e, context.Canceled) {
		t.Fatal(seen, e)
	}
}
