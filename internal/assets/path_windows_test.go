//go:build windows

package assets

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestHiddenAssetsJunctionCannotEscapeDocumentDirectory(t *testing.T) {
	s, doc, base := fixture(t)
	outside := filepath.Join(base, "outside")
	if err := os.Mkdir(outside, 0700); err != nil {
		t.Fatal(err)
	}
	image := filepath.Join(outside, "private.png")
	if err := os.WriteFile(image, pixel, 0600); err != nil {
		t.Fatal(err)
	}
	junction := filepath.Join(filepath.Dir(doc), ".assets")
	if out, err := exec.Command("cmd.exe", "/d", "/c", "mklink", "/J", junction, outside).CombinedOutput(); err != nil {
		t.Fatalf("junction: %s %v", out, err)
	}
	defer os.Remove(junction)
	if rel, err := s.Save(t.Context(), doc, "paste.png", bytes.NewReader(pixel)); err == nil || rel != "" {
		t.Fatalf("import escaped: %q %v", rel, err)
	}
	if result, err := s.Resolve(t.Context(), doc, "./.assets/private.png"); err == nil || result != "" {
		t.Fatalf("resolver escaped: %q %v", result, err)
	}
	if w := response(s, doc, "./.assets/private.png"); w.Code != 403 {
		t.Fatalf("proxy escaped: %d", w.Code)
	}
	entries, err := os.ReadDir(outside)
	if err != nil || len(entries) != 1 {
		t.Fatal("outside changed", entries, err)
	}
}
