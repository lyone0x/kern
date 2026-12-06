package toolcall

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
)

func TestReadRequiresAuthorizationAndPreservesBytes(t *testing.T) {
	root := t.TempDir()
	child := filepath.Join(root, "public")
	if err := os.Mkdir(child, 0700); err != nil {
		t.Fatal(err)
	}
	inside := filepath.Join(child, "笔记.md")
	elsewhere := filepath.Join(root, "private.md")
	raw := []byte("\ufeff# 第一章\r\n正文\r\n")
	for _, p := range []string{inside, elsewhere} {
		if err := os.WriteFile(p, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	cfg := appstate.Config{Roots: []string{root}, AgentAllowedRoots: []string{child}}
	result, err := readCommand(cfg, []string{"doc", "read", "--line-start", "2", "--line-end", "2", "--path", inside, "--json"}, "online")
	if err != nil {
		t.Fatal(err)
	}
	data := result.(map[string]any)
	if data["content"] != "正文\r\n" || data["version"] != document.Version(raw) {
		t.Fatalf("%+v", data)
	}
	for _, tc := range []struct {
		args []string
		code string
	}{
		{[]string{"doc", "read", "--path", elsewhere}, "OUT_OF_WORKSPACE"},
		{[]string{"doc", "outline", "--path", filepath.Join(t.TempDir(), "note.md")}, "OUT_OF_WORKSPACE"},
		{[]string{"doc", "read", "--path", inside, "--line-start", "3"}, "INVALID_RANGE"},
		{[]string{"doc", "read", "--path", inside, "--line-start", "2", "--line-end", "1"}, "INVALID_RANGE"},
		{[]string{"doc", "read", "--path", inside, "--line-start", "0"}, "INVALID_RANGE"},
		{[]string{"doc", "read", "--path", inside, "--line-end", "-1"}, "INVALID_RANGE"},
		{[]string{"doc", "read", "--path", inside, "--line-end", "2", "--section-id", "sec:第一章#1"}, "INVALID_RANGE"},
		{[]string{"doc", "read", "--path", inside, "--section-id", "sec:不存在#1"}, "SECTION_NOT_FOUND"},
		{[]string{"doc", "patch", "--path", inside}, "UNSUPPORTED_COMMAND"},
	} {
		_, err := readCommand(cfg, tc.args, "online")
		var app *errs.AppError
		if !errors.As(err, &app) || app.Code != tc.code {
			t.Fatalf("%v: %v", tc.args, err)
		}
	}
}
