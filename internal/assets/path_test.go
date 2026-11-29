package assets

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

func TestNewImportsUseHiddenAssetsAndRetainExistingImages(t *testing.T) {
	s, doc, _ := fixture(t)
	old := filepath.Join(filepath.Dir(doc), "assets", "旧 图.png")
	if err := os.Mkdir(filepath.Dir(old), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(old, pixel, 0600); err != nil {
		t.Fatal(err)
	}
	rel, err := s.Save(t.Context(), doc, "新 图.png", bytes.NewReader(pixel))
	if err != nil || !strings.HasPrefix(rel, "./.assets/") {
		t.Fatalf("new image path: %q %v", rel, err)
	}
	if raw, err := os.ReadFile(old); err != nil || !bytes.Equal(raw, pixel) {
		t.Fatal("old asset changed", err)
	}
	if w := response(s, doc, "./assets/旧 图.png"); w.Code != 200 {
		t.Fatal(w.Code)
	}
	if raw, _ := os.ReadFile(doc); string(raw) != "# test" {
		t.Fatal("import rewrote Markdown")
	}
}

func TestImagePathUsesTheSameAuthorizationAsReading(t *testing.T) {
	s, doc, base := fixture(t)
	name := "目录 空格/图片.png"
	target := filepath.Join(filepath.Dir(doc), filepath.FromSlash(name))
	if err := os.Mkdir(filepath.Dir(target), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, pixel, 0600); err != nil {
		t.Fatal(err)
	}
	resolved, err := s.Resolve(t.Context(), doc, name)
	expected, _ := platform.Canonical(target)
	if err != nil || resolved != expected {
		t.Fatalf("resolved path: %q %v", resolved, err)
	}
	foreign := filepath.Join(base, "outside.png")
	os.WriteFile(foreign, pixel, 0600)
	for _, test := range []struct{ doc, ref, code string }{
		{doc, "missing.png", "NOT_FOUND"}, {doc, "../outside.png", "OUT_OF_WORKSPACE"},
		{doc, "file:///C:/Windows/image.png", "OUT_OF_WORKSPACE"}, {doc, "note.md:stream.png", "OUT_OF_WORKSPACE"},
		{"", name, "UNTITLED_DOC"},
	} {
		value, err := s.Resolve(t.Context(), test.doc, test.ref)
		var app *errs.AppError
		if value != "" || !errors.As(err, &app) || app.Code != test.code {
			t.Fatalf("%q: leaked %q %v", test.ref, value, err)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = s.Resolve(ctx, doc, name); !errors.Is(err, context.Canceled) {
		t.Fatal("cancelled resolver ran", err)
	}
}
