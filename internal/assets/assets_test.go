package assets

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/lyone0x/kern/internal/errs"
)

var pixel, _ = base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8H0AAAAASUVORK5CYII=")

func fixture(t *testing.T) (*Service, string, string) {
	t.Helper()
	base := t.TempDir()
	root := filepath.Join(base, "notes")
	if err := os.Mkdir(root, 0755); err != nil {
		t.Fatal(err)
	}
	doc := filepath.Join(root, "笔记.md")
	if err := os.WriteFile(doc, []byte("# test"), 0644); err != nil {
		t.Fatal(err)
	}
	service := New(func() ([]string, error) { return []string{root}, nil })
	return service, doc, base
}
func response(s *Service, doc, rel string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", Route+"?"+url.Values{"doc": {doc}, "rel": {rel}}.Encode(), nil)
	w := httptest.NewRecorder()
	s.Middleware(http.NotFoundHandler()).ServeHTTP(w, r)
	return w
}
func TestSaveAndServe(t *testing.T) {
	s, doc, _ := fixture(t)
	a, err := s.Save(context.Background(), doc, "截图.png", bytes.NewReader(pixel))
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.Save(context.Background(), doc, "截图.png", bytes.NewReader(pixel))
	if err != nil || a == b {
		t.Fatalf("collision %s %s %v", a, b, err)
	}
	if !strings.HasPrefix(a, "./.assets/") || strings.Contains(a, "\\") {
		t.Fatal(a)
	}
	w := response(s, doc, a)
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), pixel) {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
	if w.Header().Get("Cache-Control") != "no-cache" || w.Header().Get("Content-Type") != "image/png" {
		t.Fatal(w.Header())
	}
	if entries, _ := os.ReadDir(filepath.Join(filepath.Dir(doc), ".assets")); len(entries) != 2 {
		t.Fatal(entries)
	}
}
func TestProxyBoundaries(t *testing.T) {
	s, doc, base := fixture(t)
	outside := filepath.Join(base, "secret.png")
	_ = os.WriteFile(outside, pixel, 0644)
	_ = os.WriteFile(filepath.Join(filepath.Dir(doc), "secret.txt"), []byte("private"), 0644)
	for _, rel := range []string{"../secret.png", "../../secret.png", "secret.txt", outside, "C:/Windows/secret.png", `\\server\share\x.png`, "note.md:stream.png"} {
		t.Run(rel, func(t *testing.T) {
			if w := response(s, doc, rel); w.Code != 403 {
				t.Fatalf("want 403, got %d", w.Code)
			}
		})
	}
	if w := response(s, doc, "missing.png"); w.Code != 404 {
		t.Fatal(w.Code)
	}
	foreign := filepath.Join(base, "foreign.md")
	_ = os.WriteFile(foreign, []byte("# detached"), 0644)
	if w := response(s, foreign, "secret.png"); w.Code != 403 {
		t.Fatal(w.Code)
	}
	s.Opened(foreign)
	if w := response(s, foreign, "secret.png"); w.Code != 200 {
		t.Fatal(w.Code)
	}
	s.SetOpenPaths(nil)
	if w := response(s, foreign, "secret.png"); w.Code != 403 {
		t.Fatal(w.Code)
	}
}
func TestSymlinkEscape(t *testing.T) {
	s, doc, base := fixture(t)
	outside := filepath.Join(base, "outside")
	_ = os.Mkdir(outside, 0755)
	_ = os.WriteFile(filepath.Join(outside, "image.png"), pixel, 0644)
	if err := os.Symlink(outside, filepath.Join(filepath.Dir(doc), ".assets")); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	if w := response(s, doc, "./.assets/image.png"); w.Code != 403 {
		t.Fatal(w.Code)
	}
	if _, err := s.Save(context.Background(), doc, "image.png", bytes.NewReader(pixel)); err == nil {
		t.Fatal("wrote through an escaping symlink")
	}
	entries, _ := os.ReadDir(outside)
	if len(entries) != 1 {
		t.Fatal(entries)
	}
}
func TestImportValidation(t *testing.T) {
	s, doc, _ := fixture(t)
	cases := []struct {
		name, path, file string
		data             []byte
		code             string
	}{
		{"untitled", "", "image.png", pixel, "UNTITLED_DOC"},
		{"non-image", doc, "image.txt", pixel, "INVALID_IMAGE"},
		{"spoofed extension", doc, "image.jpg", pixel, "INVALID_IMAGE"},
		{"html", doc, "image.svg", []byte("<html><script>alert(1)</script></html>"), "INVALID_IMAGE"},
		{"size", doc, "image.png", make([]byte, MaxBytes+1), "IMAGE_TOO_LARGE"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := s.Save(context.Background(), c.path, c.file, bytes.NewReader(c.data))
			var app *errs.AppError
			if !errors.As(err, &app) || app.Code != c.code {
				t.Fatal(err)
			}
		})
	}
	svg := []byte(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>`)
	rel, err := s.Save(context.Background(), doc, "test.svg", bytes.NewReader(svg))
	if err != nil {
		t.Fatal(err)
	}
	w := response(s, doc, rel)
	if w.Code != 200 || !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
		t.Fatal(w.Code, w.Header())
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = s.Save(ctx, doc, "image.png", bytes.NewReader(pixel)); err == nil {
		t.Fatal("ignored cancellation")
	}
	entries, _ := os.ReadDir(filepath.Join(filepath.Dir(doc), ".assets"))
	if len(entries) != 1 {
		t.Fatal("cancel left a file", entries)
	}
}
func TestUploadAndRouteIsolation(t *testing.T) {
	s, doc, _ := fixture(t)
	handler := s.Middleware(http.NotFoundHandler())
	request := func(header string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", Route+"?"+url.Values{"doc": {doc}, "name": {"image.png"}}.Encode(), bytes.NewReader(pixel))
		r.Header.Set("X-Kern-Upload", header)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	if w := request(""); w.Code != 403 {
		t.Fatal(w.Code)
	}
	if w := request("image"); w.Code != 200 || !strings.Contains(w.Body.String(), "relativePath") {
		t.Fatal(w.Code, w.Body.String())
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("GET", "/icons/missing.svg", nil))
	if w.Code != 404 {
		t.Fatal(w.Code)
	}
}
