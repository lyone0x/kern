package document_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
)

func TestFormatRoundTripsAndSaveAs(t *testing.T) {
	for _, newline := range []string{"LF", "CRLF"} {
		for _, bom := range []bool{false, true} {
			path := filepath.Join(t.TempDir(), "format.md")
			service := document.New()
			saved, err := service.Save(context.Background(), document.SaveRequest{Path: path, Content: "# Format\n中文\n", Newline: newline, BOM: bom})
			if err != nil {
				t.Fatal(err)
			}
			if saved.Newline != newline || saved.BOM != bom || saved.Content != "# Format\n中文\n" {
				t.Fatalf("format mismatch: %+v", saved)
			}
			saved, err = service.Save(context.Background(), document.SaveRequest{Path: path, Content: "# Updated\n中文\n", ExpectedVersion: saved.Version})
			if err != nil || saved.Newline != newline || saved.BOM != bom {
				t.Fatalf("roundtrip: %+v %v", saved, err)
			}
		}
	}
}

func TestOpenGuardsAndLargeFileThresholds(t *testing.T) {
	for _, tc := range []struct {
		name, content, code string
		large               bool
	}{
		{"normal", "# hello\n", "", false},
		{"bytes-below", strings.Repeat("a", document.LargeBytes-1), "", false},
		{"bytes-at", strings.Repeat("a", document.LargeBytes), "", true},
		{"lines-below", strings.Repeat("a\n", document.LargeLines-2), "", false},
		{"lines-at", strings.Repeat("a\n", document.LargeLines-1), "", true},
		{"nul", "# hello\x00", "BINARY_FILE", false},
		{"invalid-utf8", "hello\xff", "BINARY_FILE", false},
		{"rune-on-probe-boundary", strings.Repeat("a", 8191) + "中文", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "test.md")
			if err := os.WriteFile(path, []byte(tc.content), 0600); err != nil {
				t.Fatal(err)
			}
			got, err := document.New().Open(context.Background(), path)
			if tc.code != "" {
				var app *errs.AppError
				if !errors.As(err, &app) || app.Code != tc.code {
					t.Fatalf("expected %s, got %v", tc.code, err)
				}
			} else if err != nil || got.LargeFile != tc.large {
				t.Fatalf("open mismatch: large=%v err=%v", got.LargeFile, err)
			}
		})
	}
}

func TestConcurrentSavesAcceptOnlyOneVersion(t *testing.T) {
	service := document.New()
	path := filepath.Join(t.TempDir(), "concurrent.md")
	initial, err := service.Save(context.Background(), document.SaveRequest{Path: path, Content: "initial"})
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 2)
	var wg sync.WaitGroup
	for _, content := range []string{"first", "second"} {
		wg.Go(func() {
			_, err := service.Save(context.Background(), document.SaveRequest{Path: path, Content: content, ExpectedVersion: initial.Version})
			results <- err
		})
	}
	wg.Wait()
	close(results)
	var successes, conflicts int
	for err := range results {
		var app *errs.AppError
		if err == nil {
			successes++
		} else if errors.As(err, &app) && app.Code == "CONFLICT" {
			conflicts++
		} else {
			t.Fatal(err)
		}
	}
	if successes != 1 || conflicts != 1 {
		t.Fatalf("success=%d conflict=%d", successes, conflicts)
	}
}

func TestSavePreservesFormatAndRejectsStaleVersion(t *testing.T) {
	path := filepath.Join(t.TempDir(), "笔记.md")
	if err := os.WriteFile(path, []byte("\xef\xbb\xbf# 标题\r\n正文\r\n"), 0600); err != nil {
		t.Fatal(err)
	}
	service := document.New()
	opened, err := service.Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	if opened.Content != "# 标题\n正文\n" || opened.Newline != "CRLF" || !opened.BOM {
		t.Fatalf("wrong format: %+v", opened)
	}
	saved, err := service.Save(context.Background(), document.SaveRequest{Path: path, Content: "# 标题\n新正文\n", ExpectedVersion: opened.Version})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != "\xef\xbb\xbf# 标题\r\n新正文\r\n" {
		t.Fatalf("format changed: %q", raw)
	}
	_, err = service.Save(context.Background(), document.SaveRequest{Path: path, Content: "过期内容", ExpectedVersion: opened.Version})
	var appErr *errs.AppError
	if !errors.As(err, &appErr) || appErr.Code != "CONFLICT" {
		t.Fatalf("expected conflict, got %v", err)
	}
	current, err := service.Open(context.Background(), path)
	if err != nil || current.Version != saved.Version || current.Content != "# 标题\n新正文\n" {
		t.Fatalf("stale write changed disk: %+v %v", current, err)
	}
}

func TestSaveRechecksExternalChangeAtCommit(t *testing.T) {
	for _, create := range []bool{false, true} {
		t.Run(map[bool]string{false: "existing", true: "new"}[create], func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "race.md")
			service := document.New()
			expected := ""
			if !create {
				if err := os.WriteFile(path, []byte("original"), 0600); err != nil {
					t.Fatal(err)
				}
				expected = document.Version([]byte("original"))
			}
			// An external editor finishes after the initial read and before publish.
			service.BeforeWrite = func(_, _ string) {
				if err := os.WriteFile(path, []byte("external edit"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			_, err := service.Save(t.Context(), document.SaveRequest{Path: path, Content: "our draft", ExpectedVersion: expected})
			var app *errs.AppError
			if !errors.As(err, &app) || app.Code != "CONFLICT" {
				t.Fatalf("expected CONFLICT, got %v", err)
			}
			raw, _ := os.ReadFile(path)
			if string(raw) != "external edit" {
				t.Fatalf("overwrote external content: %q", raw)
			}
			entries, _ := os.ReadDir(filepath.Dir(path))
			if len(entries) != 1 {
				t.Fatalf("temporary file retained: %v", entries)
			}
		})
	}
}
