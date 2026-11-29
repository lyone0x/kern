package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestTaskCallsAreScopedAndFinishTruthfully(t *testing.T) {
	ctx := context.Background()
	s := NewSession(t.TempDir())
	a, e := s.CreateTask(ctx, "整理章节")
	if e != nil {
		t.Fatal(e)
	}
	b, e := s.CreateTask(ctx, "检查引用")
	if e != nil {
		t.Fatal(e)
	}
	ca, e := s.BeginCall(ctx, a.ID, "doc read")
	if e != nil {
		t.Fatal(e)
	}
	cb, e := s.BeginCall(ctx, b.ID, "search")
	if e != nil {
		t.Fatal(e)
	}
	state, e := s.State()
	if e != nil || len(state.Calls) != 2 {
		t.Fatalf("%+v %v", state, e)
	}
	if _, e = s.EndTask(ctx, a.ID); e == nil {
		t.Fatal("ended a task while its request was active")
	}
	s.ObserveContext(ca, "doc read", "C:/Notes/a.md", "", "sha256:a")
	if e = s.EndCall(ca, nil); e != nil {
		t.Fatal(e)
	}
	if e = s.EndCall(cb, context.Canceled); e != nil {
		t.Fatal(e)
	}
	state, e = s.State()
	if e != nil || len(state.Calls) != 0 {
		t.Fatalf("%+v %v", state, e)
	}
	found := map[string]Record{}
	for _, r := range state.Activities {
		found[r.TaskID] = r
	}
	if found[a.ID].Status != "observed" || found[b.ID].Status != "cancelled" {
		t.Fatalf("%+v", found)
	}
	if _, e = s.EndTask(ctx, a.ID); e != nil {
		t.Fatal(e)
	}
	if _, e = s.BeginCall(ctx, a.ID, "doc read"); e == nil {
		t.Fatal("completed task accepted another call")
	}
	if _, e = s.RenameTask(ctx, b.ID, "核对链接"); e != nil {
		t.Fatal(e)
	}
}
func TestTasksSurviveNewSessionWithoutPretendingToRun(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s := NewSession(dir)
	a, e := s.CreateTask(ctx, "离线任务")
	if e != nil {
		t.Fatal(e)
	}
	call, e := s.BeginCall(ctx, a.ID, "doc read")
	if e != nil {
		t.Fatal(e)
	}
	s.ObserveContext(call, "doc read", "C:/Notes/a.md", "", "sha256:a")
	if e = s.EndCall(call, nil); e != nil {
		t.Fatal(e)
	}
	restored := NewSession(dir)
	state, e := restored.State()
	if e != nil {
		t.Fatal(e)
	}
	if len(state.Tasks) != 1 || state.Tasks[0].Status != "interrupted" || len(state.Calls) != 0 || state.Activities[0].TaskID != a.ID {
		t.Fatalf("%+v", state)
	}
	c, e := restored.BeginCall(ctx, a.ID, "search")
	if e != nil {
		t.Fatal(e)
	}
	if e = restored.EndCall(c, errors.New("search failed")); e != nil {
		t.Fatal(e)
	}
	state, _ = restored.State()
	if state.Tasks[0].Status != "waiting" || state.Activities[0].Status != "failed" {
		t.Fatalf("%+v", state)
	}
}
func TestCallErrorAfterObservationIsNotReportedAsSuccess(t *testing.T) {
	s := NewSession(t.TempDir())
	task, err := s.CreateTask(t.Context(), "定位文档")
	if err != nil {
		t.Fatal(err)
	}
	ctx, err := s.BeginCall(t.Context(), task.ID, "doc open")
	if err != nil {
		t.Fatal(err)
	}
	s.ObserveContext(ctx, "doc open", "C:/Notes/a.md", "", "sha256:a")
	if err = s.EndCall(ctx, errors.New("window closing")); err != nil {
		t.Fatal(err)
	}
	state, err := s.State()
	if err != nil || state.Activities[0].Status != "failed" {
		t.Fatalf("%+v %v", state, err)
	}
}

func TestCorruptTaskMetadataIsNotOverwritten(t *testing.T) {
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "agent"), 0700)
	p := filepath.Join(dir, "agent", "tasks.json")
	os.WriteFile(p, []byte("broken"), 0600)
	s := NewSession(dir)
	if _, e := s.CreateTask(context.Background(), "new"); e == nil {
		t.Fatal("accepted corrupt metadata")
	}
	raw, _ := os.ReadFile(p)
	if string(raw) != "broken" {
		t.Fatal("overwrote corrupt metadata")
	}
}
