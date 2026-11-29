package agent

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
)

func assertCode(t *testing.T, e error, code string) {
	t.Helper()
	var app *errs.AppError
	if !errors.As(e, &app) || app.Code != code {
		t.Fatalf("wanted %s, got %v", code, e)
	}
}

func TestTaskCapacityRecoversAfterUserArchivesOne(t *testing.T) {
	s := NewSession(t.TempDir())
	ctx := t.Context()
	var first Task
	for i := 0; i < 200; i++ {
		task, e := s.CreateTask(ctx, fmt.Sprint(i))
		if e != nil {
			t.Fatal(i, e)
		}
		if i == 0 {
			first = task
		}
	}
	_, e := s.CreateTask(ctx, "overflow")
	assertCode(t, e, "TASKS_FULL")
	if e = s.ArchiveTask(ctx, first.ID, true); e != nil {
		t.Fatal(e)
	}
	if _, e = s.CreateTask(ctx, "new task"); e != nil {
		t.Fatal("archive did not free space", e)
	}
	tasks, e := s.Tasks()
	if e != nil || len(tasks) != 200 {
		t.Fatal(len(tasks), e)
	}
}

func TestInterruptedDiscardFinishesAuditWithoutRevivingProposal(t *testing.T) {
	dir := t.TempDir()
	s := NewSession(dir)
	ctx := t.Context()
	before, after := []byte("old"), []byte("new")
	r, e := s.Stage(ctx, Record{Path: "C:/notes/a.md", Before: document.Version(before), After: document.Version(after)}, before, after)
	if e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(s.History.dir, "history.jsonl")
	backup, e := os.ReadFile(file)
	if e != nil {
		t.Fatal(e)
	}
	os.Remove(file)
	os.Mkdir(file, 0700)
	if e = s.Finish(r.ID, false); e == nil {
		t.Fatal("failed audit acknowledged")
	}
	os.Remove(file)
	os.WriteFile(file, backup, 0600)
	restored := NewSession(dir)
	state, e := restored.State()
	if e != nil || len(state.Activities) != 1 || state.Activities[0].Status != "discarded" {
		t.Fatalf("decision recovery %+v %v", state, e)
	}
	if _, e = restored.Patch(r.ID); e == nil {
		t.Fatal("discard revived")
	}
	if _, e = os.Stat(filepath.Join(s.History.dir, "proposals", r.ID+".json")); !os.IsNotExist(e) {
		t.Fatal("retired payload remains", e)
	}
}

func TestProtectedSnapshotCapacityRefusesBeforeCommit(t *testing.T) {
	s := NewSession(t.TempDir())
	ctx := t.Context()
	task, e := s.CreateTask(ctx, "snapshot limit")
	if e != nil {
		t.Fatal(e)
	}
	var ids []string
	raw := []byte("unchanged")
	for i := 0; i < maxSnapshots; i++ {
		call, e := s.BeginCall(ctx, task.ID, "doc patch")
		if e != nil {
			t.Fatal(e)
		}
		r, e := s.History.Apply(call, RecordContext(call, Record{Before: document.Version(raw), After: document.Version([]byte(fmt.Sprint(i)))}), raw, func() error { return nil })
		if e != nil {
			t.Fatal(e)
		}
		s.RecordCall(call, r)
		if e = s.EndCall(call, nil); e != nil {
			t.Fatal(e)
		}
		ids = append(ids, r.ID)
	}
	call, e := s.BeginCall(ctx, task.ID, "doc patch")
	if e != nil {
		t.Fatal(e)
	}
	committed := false
	_, e = s.History.Apply(call, RecordContext(call, Record{Before: document.Version(raw)}), raw, func() error { committed = true; return nil })
	assertCode(t, e, "SNAPSHOTS_FULL")
	if committed {
		t.Fatal("capacity failure after commit")
	}
	if e = s.EndCall(call, e); e != nil {
		t.Fatal(e)
	}
	if _, _, e = s.History.Snapshot(ids[0]); e != nil {
		t.Fatal("protected snapshot gone", e)
	}
	if _, e = s.EndTask(ctx, task.ID); e != nil {
		t.Fatal(e)
	}
	if _, e = s.History.Apply(ctx, Record{Before: document.Version(raw)}, raw, func() error { return nil }); e != nil {
		t.Fatal("capacity not released", e)
	}
	list, _ := os.ReadDir(filepath.Join(s.History.dir, "snapshots"))
	if len(list) != maxSnapshots {
		t.Fatal(len(list))
	}
}
func TestProposalCapacityAndCancelledPreparationPreserveExisting(t *testing.T) {
	s := NewSession(t.TempDir())
	ctx := t.Context()
	before, after := []byte("before"), []byte("after")
	var ids []string
	stage := func(ctx context.Context) (Record, error) {
		return s.Stage(ctx, Record{Path: "C:/notes/a.md", Before: document.Version(before), After: document.Version(after)}, before, after)
	}
	for i := 0; i < 50; i++ {
		r, e := stage(ctx)
		if e != nil {
			t.Fatal(e)
		}
		ids = append(ids, r.ID)
	}
	_, e := stage(ctx)
	assertCode(t, e, "STAGING_FULL")
	if _, e = s.Patch(ids[0]); e != nil {
		t.Fatal(e)
	}
	files, _ := os.ReadDir(filepath.Join(s.History.dir, "proposals"))
	if len(files) != 50 {
		t.Fatalf("leaked payloads %d", len(files))
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, e = stage(cancelled); !errors.Is(e, context.Canceled) {
		t.Fatal(e)
	}
	if e = s.Finish(ids[0], false); e != nil {
		t.Fatal(e)
	}
	if _, e = stage(ctx); e != nil {
		t.Fatal("not recoverable", e)
	}
	state, e := NewSession(filepath.Dir(s.History.dir)).State()
	if e != nil {
		t.Fatal(e)
	}
	pending := 0
	for _, r := range state.Activities {
		if r.Status == "staged" {
			pending++
		}
	}
	if pending != 50 || len(state.Activities) > maxRecords {
		t.Fatalf("pending=%d activities=%d", pending, len(state.Activities))
	}
}
func TestFailedManifestWriteKeepsProposalAndPause(t *testing.T) {
	dir := t.TempDir()
	s := NewSession(dir)
	ctx := t.Context()
	before, after := []byte("before"), []byte("after")
	r, e := s.Stage(ctx, Record{Path: "C:/notes/a.md", Before: document.Version(before), After: document.Version(after)}, before, after)
	if e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(s.History.dir, "session.json")
	backup, e := os.ReadFile(file)
	if e != nil {
		t.Fatal(e)
	}
	if e = os.Remove(file); e != nil {
		t.Fatal(e)
	}
	if e = os.Mkdir(file, 0700); e != nil {
		t.Fatal(e)
	}
	if e = s.Finish(r.ID, false); e == nil {
		t.Fatal("failed discard acknowledged")
	}
	if e = s.SetPaused(ctx, true); e == nil {
		t.Fatal("failed pause acknowledged")
	}
	p, e := s.Patch(r.ID)
	if e != nil || p.Record.Status != "staged" {
		t.Fatalf("proposal lost %+v %v", p, e)
	}
	state, e := s.State()
	if e != nil || state.Paused {
		t.Fatal("failed pause changed memory", e)
	}
	if e = os.Remove(file); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(file, backup, 0600); e != nil {
		t.Fatal(e)
	}
	if e = s.Finish(r.ID, false); e != nil {
		t.Fatal(e)
	}
}
