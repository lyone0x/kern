package update

import (
	"os"
	"testing"

	"github.com/lyone0x/kern/internal/appstate"
)

// Opt-in protocol check against the published repository. Never installs the
// result, mutates a release, or uses a personal application data directory.
func TestPublicReleaseDownload(t *testing.T) {
	if os.Getenv("KERN_TEST_PUBLIC_UPDATE") != "1" {
		t.Skip("explicit network verification only")
	}
	for _, kind := range []string{"portable", "installed"} {
		t.Run(kind, func(t *testing.T) {
			store, err := appstate.New(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			manager := New(store, Options{Current: "0.0.0", Kind: kind, Arch: "amd64"})
			defer manager.Close()
			state := manager.Check(t.Context(), true)
			if state.Status != "available" {
				t.Fatalf("published release: %+v", state)
			}
			state = manager.Download(t.Context())
			if state.Status != "ready" {
				t.Fatalf("download: %+v", state)
			}
			if _, err = manager.VerifiedPath(t.Context()); err != nil {
				t.Fatal(err)
			}
			t.Logf("verified %s: %d bytes %s", state.Candidate.Name, state.Received, state.Candidate.Digest)
		})
	}
}
