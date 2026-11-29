package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/lyone0x/kern/internal/errs"
	"os"
	"path/filepath"
	"testing"

	"github.com/lyone0x/kern/internal/document"
)

func TestArchiveAndCompletedRetentionDoNotDiscardPendingTask(t *testing.T) {
	dir := t.TempDir()
	s := NewSession(dir)
	ctx := t.Context()
	pending, e := s.CreateTask(ctx, "待审阅")
	if e != nil {
		t.Fatal(e)
	}
	before, after := []byte("old"), []byte("new")
	r, e := s.Stage(ctx, Record{TaskID: pending.ID, Path: "C:/Notes/a.md", Before: document.Version(before), After: document.Version(after)}, before, after)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.EndTask(ctx, pending.ID); e != nil {
		t.Fatal(e)
	}
	if e = s.ArchiveTask(ctx, pending.ID, true); e == nil {
		t.Fatal("pending task hidden")
	}
	for i := 0; i < 55; i++ {
		task, e := s.CreateTask(ctx, fmt.Sprint(i))
		if e != nil {
			t.Fatal(e)
		}
		if _, e = s.EndTask(ctx, task.ID); e != nil {
			t.Fatal(e)
		}
	}
	tasks, e := s.Tasks()
	if e != nil || len(tasks) != 51 {
		t.Fatalf("expected 50 recent plus pinned, got %d %v", len(tasks), e)
	}
	if _, e = s.Patch(r.ID); e != nil {
		t.Fatal("pinned proposal lost", e)
	}
	last := tasks[len(tasks)-1]
	if e = s.ArchiveTask(ctx, last.ID, true); e != nil {
		t.Fatal(e)
	}
	s = NewSession(dir)
	state, e := s.State()
	if e != nil {
		t.Fatal(e)
	}
	if !state.Tasks[len(state.Tasks)-1].Archived {
		t.Fatal("archive not restored")
	}
	if e = s.ArchiveTask(ctx, last.ID, false); e != nil {
		t.Fatal(e)
	}
}

func TestCorruptManifestDoesNotFallBackToLegacyState(t *testing.T) {
	dir := t.TempDir()
	s := NewSession(dir)
	ctx := t.Context()
	task, e := s.CreateTask(ctx, "legacy")
	if e != nil {
		t.Fatal(e)
	}
	raw, _ := json.Marshal([]Task{task})
	legacy := filepath.Join(dir, "agent", "tasks.json")
	os.WriteFile(legacy, raw, 0600)
	manifest := filepath.Join(dir, "agent", "session.json")
	os.WriteFile(manifest, []byte("broken"), 0600)
	s = NewSession(dir)
	if _, e = s.State(); e == nil {
		t.Fatal("corrupt manifest ignored")
	}
	if e = s.SetPaused(ctx, false); e == nil {
		t.Fatal("corrupt pause overwritten")
	}
	bytes, _ := os.ReadFile(manifest)
	if string(bytes) != "broken" {
		t.Fatal("corrupt file modified")
	}
	os.Remove(manifest)
	s = NewSession(dir)
	if _, e = s.State(); e == nil {
		t.Fatal("missing manifest ignored")
	}
	os.Remove(filepath.Join(dir, "agent", "recovery.version")) // exact legacy fixture has no migration marker
	s = NewSession(dir)
	state, e := s.State()
	if e != nil || len(state.Tasks) != 1 {
		t.Fatalf("legacy migration failed %+v %v", state, e)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if e = s.SetPaused(cancelled, true); e == nil {
		t.Fatal("cancelled pause succeeded")
	}
	state, e = s.State()
	if e != nil || state.Paused {
		t.Fatal("failed write changed memory", e)
	}
	if e = s.SetPaused(ctx, true); e != nil {
		t.Fatal(e)
	}
	if _, e = os.Stat(manifest); e != nil {
		t.Fatal(e)
	}
}

func TestInterruptedCallIsRetainedAndActiveHistoryIsBounded(t *testing.T) {
	dir := t.TempDir()
	s := NewSession(dir)
	ctx := t.Context()
	task, e := s.CreateTask(ctx, "有限历史")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.BeginCall(ctx, task.ID, "doc patch"); e != nil {
		t.Fatal(e)
	}
	s = NewSession(dir)
	state, e := s.State()
	if e != nil {
		t.Fatal(e)
	}
	if len(state.Calls) != 0 || len(state.Activities) != 1 || state.Activities[0].Status != "interrupted" {
		t.Fatalf("interrupted call missing: %+v", state)
	}
	for i := 1; i < maxRecords; i++ {
		call, e := s.BeginCall(ctx, task.ID, "doc read")
		if e != nil {
			t.Fatal(i, e)
		}
		if e = s.EndCall(call, nil); e != nil {
			t.Fatal(e)
		}
	}
	_, e = s.BeginCall(ctx, task.ID, "doc patch")
	var app *errs.AppError
	if !errors.As(e, &app) || app.Code != "HISTORY_FULL" {
		t.Fatalf("active history silently evicted: %v", e)
	}
	if _, e = s.EndTask(ctx, task.ID); e != nil {
		t.Fatal(e)
	}
	call, e := s.BeginCall(ctx, "", "doc read")
	if e != nil {
		t.Fatal("capacity did not recover", e)
	}
	if e = s.EndCall(call, nil); e != nil {
		t.Fatal(e)
	}
	state, e = s.State()
	if e != nil || len(state.Activities) > maxRecords {
		t.Fatalf("unbounded history %d %v", len(state.Activities), e)
	}
}

func TestCorruptProposalRetainsIdentityAndCanBeDiscarded(t *testing.T) {
	dir := t.TempDir()
	s := NewSession(dir)
	before, after := []byte("old"), []byte("new")
	r, e := s.Stage(t.Context(), Record{Path: "C:/Notes/a.md", Before: document.Version(before), After: document.Version(after)}, before, after)
	if e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(dir, "agent", "proposals", r.ID+".json")
	if e = os.WriteFile(file, []byte("broken"), 0600); e != nil {
		t.Fatal(e)
	}
	s = NewSession(dir)
	state, e := s.State()
	if e != nil || len(state.Activities) != 1 || state.Activities[0].RecoveryError == "" {
		t.Fatalf("missing recoverable error %+v %v", state, e)
	}
	if _, e = s.Patch(r.ID); e == nil {
		t.Fatal("corrupt proposal used")
	}
	if e = s.Finish(r.ID, true); e == nil {
		t.Fatal("corrupt proposal accepted")
	}
	raw, _ := os.ReadFile(file)
	if string(raw) != "broken" {
		t.Fatal("overwrote evidence")
	}
	if e = s.Finish(r.ID, false); e != nil {
		t.Fatal(e)
	}
}

func TestAcceptedDraftNeedsSaveBeforeRecoveryIsRetired(t *testing.T) {
	for _, saved := range []bool{false, true} {
		t.Run(fmt.Sprint(saved), func(t *testing.T) {
			dir := t.TempDir()
			s := NewSession(dir)
			before, after := []byte("old"), []byte("new")
			r, e := s.Stage(t.Context(), Record{Path: "C:/Notes/a.md", Before: document.Version(before), After: document.Version(after)}, before, after)
			if e != nil {
				t.Fatal(e)
			}
			if e = s.Finish(r.ID, true); e != nil {
				t.Fatal(e)
			}
			if saved {
				if e = s.ConfirmSaved("C:/Notes/a.md"); e != nil {
					t.Fatal(e)
				}
			}
			s = NewSession(dir)
			p, e := s.Patch(r.ID)
			if saved && e == nil {
				t.Fatal("saved proposal remains pending")
			}
			if !saved && (e != nil || p.Record.Status != "staged" || !p.Record.Recovered) {
				t.Fatalf("unsaved acceptance lost %+v %v", p, e)
			}
		})
	}
}

func TestPendingProposalAndPausesSurviveRestart(t *testing.T) {
	dir := t.TempDir()
	s := NewSession(dir)
	ctx := t.Context()
	task, e := s.CreateTask(ctx, "恢复建议")
	if e != nil {
		t.Fatal(e)
	}
	before, after := []byte("\xef\xbb\xbf# A\r\nold\r\n"), []byte("\xef\xbb\xbf# A\r\nnew\r\n")
	r, e := s.Stage(ctx, Record{TaskID: task.ID, Path: "C:/Notes/a.md", Action: "doc patch", Before: document.Version(before), After: document.Version(after)}, before, after)
	if e != nil {
		t.Fatal(e)
	}
	if e = s.SetTaskPaused(ctx, task.ID, true); e != nil {
		t.Fatal(e)
	}
	if e = s.SetPaused(ctx, true); e != nil {
		t.Fatal(e)
	}
	restored := NewSession(dir)
	state, e := restored.State()
	if e != nil {
		t.Fatal(e)
	}
	if !state.Paused || len(state.Tasks) != 1 || !state.Tasks[0].Paused || state.Tasks[0].Status != "interrupted" || len(state.Calls) != 0 {
		t.Fatalf("bad recovery: %+v", state)
	}
	patch, e := restored.Patch(r.ID)
	if e != nil {
		t.Fatal(e)
	}
	if patch.Base != "# A\nold\n" || patch.Proposal != "# A\nnew\n" || patch.Record.Status != "staged" {
		t.Fatalf("lost proposal: %+v", patch)
	}
	if e = restored.Finish(r.ID, false); e != nil {
		t.Fatal(e)
	}
	again := NewSession(dir)
	if _, e = again.Patch(r.ID); e == nil {
		t.Fatal("discarded proposal revived")
	}
	state, e = again.State()
	if e != nil || len(state.Activities) != 1 || state.Activities[0].Status != "discarded" {
		t.Fatalf("lost decision %+v %v", state, e)
	}
}
