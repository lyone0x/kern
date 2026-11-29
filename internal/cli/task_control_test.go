package cli

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/platform"
)

func TestPauseDuringProbeOrQueuePreventsCommit(t *testing.T) {
	for _, scenario := range []string{"global/queued", "global/first-probe", "global/commit-probe", "global/stage", "task/queued", "task/first-probe", "task/commit-probe", "task/stage"} {
		t.Run(scenario, func(t *testing.T) {
			scope, point, _ := strings.Cut(scenario, "/")
			root, e := platform.Canonical(t.TempDir())
			if e != nil {
				t.Fatal(e)
			}
			store, e := appstate.New(t.TempDir())
			if e != nil {
				t.Fatal(e)
			}
			cfg := appstate.DefaultConfig()
			cfg.Roots = []string{root}
			if e = store.UpdateConfig(t.Context(), cfg); e != nil {
				t.Fatal(e)
			}
			s := agent.NewSession(store.Dir())
			r := Runner{Store: store, Online: true, Agent: s}
			task, e := s.CreateTask(t.Context(), "pause")
			if e != nil {
				t.Fatal(e)
			}
			p := filepath.Join(root, "a.md")
			raw := []byte("# A\noriginal\n")
			if e = os.WriteFile(p, raw, 0600); e != nil {
				t.Fatal(e)
			}
			version := document.Version(raw)
			reached := make(chan struct{}, 1)
			resume := make(chan struct{})
			defer close(resume)
			count := 0
			s.Ask = func(q agent.Probe) {
				count++
				hold := point == "first-probe" || point == "stage" || (point == "commit-probe" && count == 2)
				if hold {
					reached <- struct{}{}
					go func() {
						<-resume
						kind := "active"
						if point == "stage" {
							kind = "dirty"
						}
						s.Answer(q.ID, agent.Human{Kind: kind, Version: version})
					}()
				} else {
					s.Answer(q.ID, agent.Human{Kind: "active", Version: version})
				}
			}
			var release func()
			if point == "queued" {
				release, e = s.Lock(t.Context())
				if e != nil {
					t.Fatal(e)
				}
				defer func() {
					if release != nil {
						release()
					}
				}()
				s.Changed = func(rec agent.Record) {
					if rec.Status == "running" {
						reached <- struct{}{}
					}
				}
			}
			done := make(chan error, 1)
			go func() {
				_, e := r.Dispatch(t.Context(), []string{"doc", "patch", "--path", p, "--section-id", "sec:A#1", "--op", "replace", "--content", "changed", "--expected-version", version, "--task-id", task.ID})
				done <- e
			}()
			select {
			case <-reached:
			case <-time.After(time.Second):
				t.Fatal("request did not reach controlled boundary")
			}
			ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
			defer cancel()
			// Pausing cannot wait behind a request that is waiting for the UI itself.
			want := "AGENT_PAUSED"
			if scope == "task" {
				want = "TASK_PAUSED"
				e = s.SetTaskPaused(ctx, task.ID, true)
			} else {
				e = s.SetPaused(ctx, true)
			}
			if e != nil {
				t.Fatal("pause waited for write lane", e)
			}
			if release != nil {
				release()
				release = nil
			} else {
				resume <- struct{}{}
			}
			select {
			case e = <-done:
				if !codeIs(e, want) {
					t.Fatalf("%v", e)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("paused request did not finish")
			}
			actual, e := os.ReadFile(p)
			if e != nil || string(actual) != string(raw) {
				t.Fatalf("disk overwritten %q %v", actual, e)
			}
			state, e := s.State()
			if e != nil {
				t.Fatal(e)
			}
			for _, a := range state.Activities {
				if a.Status == "staged" || a.Status == "applied" {
					t.Fatalf("paused mutation became %s", a.Status)
				}
			}
		})
	}
}
