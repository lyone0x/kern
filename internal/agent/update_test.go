package agent

import "testing"

func TestUpdateReservationBlocksNewCallsWithoutChangingPausePreference(t *testing.T) {
	s := NewSession(t.TempDir())
	ctx, e := s.BeginCall(t.Context(), "", "doc read")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.ReserveUpdate(t.Context()); e == nil {
		t.Fatal("reserved while call is active")
	}
	if e = s.EndCall(ctx, nil); e != nil {
		t.Fatal(e)
	}
	release, e := s.ReserveUpdate(t.Context())
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.BeginCall(t.Context(), "", "doc read"); e == nil {
		t.Fatal("new call entered updating session")
	}
	if e = s.CommitWrite(t.Context(), func() error { t.Fatal("commit during update"); return nil }); e == nil {
		t.Fatal("write allowed")
	}
	state, e := s.State()
	if e != nil || state.Paused {
		t.Fatal("changed user pause", e)
	}
	release()
	if _, e = s.BeginCall(t.Context(), "", "doc read"); e != nil {
		t.Fatal(e)
	}
}
