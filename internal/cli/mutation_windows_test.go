//go:build windows

package cli

import (
	"context"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/platform"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestOfflineMutations(t *testing.T) {
	dir, notes := t.TempDir(), t.TempDir()
	s, err := appstate.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := appstate.DefaultConfig()
	cfg.Roots = []string{notes}
	if err = s.UpdateConfig(context.Background(), cfg); err != nil {
		t.Fatal(err)
	}
	r := Runner{Store: s}
	run := func(args ...string) (any, error) { return r.Dispatch(context.Background(), args) }
	p := filepath.Join(notes, "doc.md")
	body := "\ufeff# A\r\nbody\r\n# B\nuntouched"
	v := document.Version([]byte(body))
	if _, err = run("doc", "create", "--path", p, "--content", body); err != nil {
		t.Fatal(err)
	}
	if _, err = run("doc", "create", "--path", p); !codeIs(err, "ALREADY_EXISTS") {
		t.Fatal(err)
	}
	patch := []string{"doc", "patch", "--path", p, "--section-id", "sec:A#1", "--op", "replace", "--content", "new", "--expected-version", v}
	if _, err = run(patch...); err != nil {
		t.Fatal(err)
	}
	if _, err = run(patch...); !codeIs(err, "CONFLICT") {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(p)
	if string(raw) != "\ufeff# A\r\nnew\r\n# B\nuntouched" {
		t.Fatalf("%q", raw)
	}
	hist := agent.NewHistory(dir)
	entries, err := hist.List()
	if err != nil || len(entries) != 4 || entries[1].ErrorCode != "ALREADY_EXISTS" || entries[3].ErrorCode != "CONFLICT" {
		t.Fatalf("missing durable outcomes: %+v %v", entries, err)
	}
	entries = slices.DeleteFunc(entries, func(r agent.Record) bool { return r.Status != "applied" })
	if len(entries) != 2 {
		t.Fatalf("%+v %v", entries, err)
	}
	_, snap, err := hist.Snapshot(entries[1].ID)
	if err != nil || string(snap) != body {
		t.Fatal(string(snap), err)
	}
	release, err := platform.AcquireWriterLease(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	if _, err = run("doc", "create", "--path", filepath.Join(notes, "pending.md")); !codeIs(err, "WORKSPACE_BUSY") {
		t.Fatal(err)
	}
}
