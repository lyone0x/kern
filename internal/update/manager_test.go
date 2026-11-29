package update

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/lyone0x/kern/internal/appstate"
)

func TestRateLimitSurvivesRestartAndFailedCheckClearsCandidate(t *testing.T) {
	var mode atomic.Int32
	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		switch mode.Load() {
		case 1:
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(429)
		case 2:
			w.Write([]byte("invalid"))
		default:
			json.NewEncoder(w).Encode(releaseFixture("v0.3.0", "portable.zip"))
		}
	}))
	defer srv.Close()
	store, e := appstate.New(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	options := Options{Current: "0.2.0", Kind: "portable", Arch: "amd64", Client: fixtureClient(srv.URL)}
	manager := New(store, options)
	defer manager.Close()
	if manager.Check(t.Context(), true).Candidate == nil {
		t.Fatal("missing initial candidate")
	}
	mode.Store(2)
	if state := manager.Check(t.Context(), true); state.Status != "error" || state.Candidate != nil {
		t.Fatalf("stale candidate %+v", state)
	}
	mode.Store(1)
	if state := manager.Check(t.Context(), true); state.Code != "UPDATE_RATE_LIMIT" {
		t.Fatalf("%+v", state)
	}
	restored := New(store, options)
	defer restored.Close()
	state := restored.Check(t.Context(), true)
	if state.Code != "UPDATE_RATE_LIMIT" || requests.Load() != 3 || !state.RetryAt.After(time.Now()) {
		t.Fatalf("rate limit lost %+v calls=%d", state, requests.Load())
	}
}

func TestCheckIntervalManualRetryAndPreferencePersistence(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		json.NewEncoder(w).Encode(releaseFixture("v0.3.0", "portable.zip"))
	}))
	defer srv.Close()
	store, e := appstate.New(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	options := Options{Current: "0.2.0", Kind: "portable", Arch: "amd64", Client: fixtureClient(srv.URL)}
	manager := New(store, options)
	defer manager.Close()
	if manager.Check(t.Context(), false).Status != "available" {
		t.Fatal(manager.State())
	}
	manager.Check(t.Context(), false)
	if calls != 1 {
		t.Fatal("checked again before 24h", calls)
	}
	manager.Check(t.Context(), true)
	if calls != 2 {
		t.Fatal("manual check unavailable", calls)
	}
	if e = manager.SetAutomatic(false); e != nil {
		t.Fatal(e)
	}
	restored := New(store, options)
	defer restored.Close()
	restored.Check(t.Context(), false)
	if calls != 2 || restored.State().Automatic {
		t.Fatal("automatic preference not restored")
	}
	restored.Check(t.Context(), true)
	if calls != 3 {
		t.Fatal("manual check should work when automatic disabled")
	}
}

func TestDownloadVerifiesAndCancellationNeverPublishes(t *testing.T) {
	for _, scenario := range []string{"ok", "hash", "truncated", "cancel", "redirect", "rate", "wrong-type"} {
		t.Run(scenario, func(t *testing.T) {
			body := testZIP(t)
			if scenario == "wrong-type" {
				body = []byte("PK\x03\x04not a complete zip archive")
			}
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if strings.Contains(r.URL.Path, "latest") {
					if scenario == "rate" {
						w.Header().Set("Retry-After", "60")
						w.WriteHeader(429)
						return
					}
					data := releaseFixture("v0.3.0", "portable.zip")
					data.Assets[0].Size = int64(len(body))
					data.Assets[0].Digest = fmt.Sprintf("sha256:%x", sha256.Sum256(body))
					json.NewEncoder(w).Encode(data)
					return
				}
				if scenario == "redirect" {
					http.Redirect(w, r, "https://example.invalid/file", 302)
					return
				}
				if scenario == "cancel" {
					w.WriteHeader(200)
					w.(http.Flusher).Flush()
					<-r.Context().Done()
					return
				}
				if scenario == "hash" {
					changed := bytes.Clone(body)
					changed[len(changed)-1] ^= 1
					w.Write(changed)
					return
				}
				if scenario == "truncated" {
					w.Write(body[:8])
					return
				}
				w.Write(body)
			}))
			defer srv.Close()
			store, e := appstate.New(t.TempDir())
			if e != nil {
				t.Fatal(e)
			}
			client := fixtureClient(srv.URL)
			manager := New(store, Options{Current: "0.2.0", Kind: "portable", Arch: "amd64", Client: client})
			defer manager.Close()
			state := manager.Check(t.Context(), true)
			if scenario == "rate" {
				if state.Code != "UPDATE_RATE_LIMIT" {
					t.Fatalf("%+v", state)
				}
				return
			}
			if state.Status != "available" {
				t.Fatalf("%+v", state)
			}
			ctx := t.Context()
			if scenario == "cancel" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithCancel(ctx)
				manager.Changed = func(s State) {
					if s.Status == "downloading" {
						cancel()
					}
				}
			}
			state = manager.Download(ctx)
			if scenario == "ok" {
				if state.Status != "ready" {
					t.Fatalf("%+v", state)
				}
				file, e := manager.VerifiedPath(t.Context())
				if e != nil {
					t.Fatal(e)
				}
				data, _ := os.ReadFile(file)
				if string(data) != string(body) {
					t.Fatal("different bytes")
				}
				os.WriteFile(file, []byte("tampered"), 0600)
				if _, e = manager.VerifiedPath(t.Context()); e == nil {
					t.Fatal("tampered cache opened")
				}
				if state = manager.Download(t.Context()); state.Status != "ready" {
					t.Fatalf("tamper retry: %+v", state)
				}
				if state = manager.Check(t.Context(), true); state.Status != "available" {
					t.Fatalf("cannot recheck after download: %+v", state)
				}
			} else {
				if state.Status == "ready" {
					t.Fatal("bad package ready")
				}
				if files, _ := filepath.Glob(filepath.Join(store.Dir(), "updates", "*.part")); len(files) != 0 {
					t.Fatal("partial file retained")
				}
			}
		})
	}
}

func testZIP(t *testing.T) []byte {
	t.Helper()
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for _, name := range []string{"kern.exe", "kern-cli.exe", "portable.flag"} {
		entry, e := writer.Create(name)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = entry.Write([]byte("test payload")); e != nil {
			t.Fatal(e)
		}
	}
	if e := writer.Close(); e != nil {
		t.Fatal(e)
	}
	return buffer.Bytes()
}

// Rewrite only the transport destination; the updater still validates canonical
// GitHub URLs and follows the same redirect policy as the shipped client.
type fixtureTransport struct{ endpoint string }

func (t fixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if !safeURL(r.URL.String(), strings.Contains(r.URL.Path, "latest")) {
		return nil, fmt.Errorf("unexpected URL %s", r.URL)
	}
	clone := r.Clone(r.Context())
	u := *r.URL
	clone.URL = &u
	target, _ := http.NewRequest("GET", t.endpoint, nil)
	clone.URL.Scheme = target.URL.Scheme
	clone.URL.Host = target.URL.Host
	return http.DefaultTransport.RoundTrip(clone)
}
func fixtureClient(endpoint string) *http.Client {
	return &http.Client{Transport: fixtureTransport{endpoint}}
}
