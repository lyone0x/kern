package agent

import (
	"context"
	"errors"
	"testing"

	"github.com/lyone0x/kern/internal/errs"
)

func TestTaskAndGlobalPauseComposeWithoutBlockingReads(t *testing.T) {
	s := NewSession(t.TempDir())
	ctx := t.Context()
	a, e := s.CreateTask(ctx, "A")
	if e != nil {
		t.Fatal(e)
	}
	b, e := s.CreateTask(ctx, "B")
	if e != nil {
		t.Fatal(e)
	}
	ca, e := s.BeginCall(ctx, a.ID, "doc patch")
	if e != nil {
		t.Fatal(e)
	}
	cb, e := s.BeginCall(ctx, b.ID, "doc patch")
	if e != nil {
		t.Fatal(e)
	}
	defer s.EndCall(ca, nil)
	defer s.EndCall(cb, nil)
	code := func(e error, want string) {
		t.Helper()
		var app *errs.AppError
		if !errors.As(e, &app) || app.Code != want {
			t.Fatalf("want %s, got %v", want, e)
		}
	}
	if e = s.SetTaskPaused(ctx, a.ID, true); e != nil {
		t.Fatal(e)
	}
	code(s.CheckWrite(ca), "TASK_PAUSED")
	if e = s.CheckWrite(cb); e != nil {
		t.Fatal(e)
	}
	read, e := s.BeginCall(ctx, a.ID, "doc read")
	if e != nil {
		t.Fatal(e)
	}
	s.EndCall(read, nil)
	if e = s.SetPaused(ctx, true); e != nil {
		t.Fatal(e)
	}
	if e = s.SetTaskPaused(ctx, a.ID, false); e != nil {
		t.Fatal(e)
	}
	code(s.CheckWrite(ca), "AGENT_PAUSED")
	code(s.CheckWrite(cb), "AGENT_PAUSED")
	if e = s.SetPaused(ctx, false); e != nil {
		t.Fatal(e)
	}
	if e = s.CheckWrite(ca); e != nil {
		t.Fatal(e)
	}
	cancelled, cancel := context.WithCancel(ca)
	cancel()
	committed := false
	if e = s.CommitWrite(cancelled, func() error { committed = true; return nil }); !errors.Is(e, context.Canceled) || committed {
		t.Fatalf("cancel committed=%v err=%v", committed, e)
	}
	if e = s.SetTaskPaused(ctx, a.ID, true); e != nil {
		t.Fatal(e)
	}
	code(s.CommitWrite(ca, func() error { committed = true; return nil }), "TASK_PAUSED")
	if committed {
		t.Fatal("paused commit ran")
	}
}
