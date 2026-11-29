//go:build windows

package update

import (
	"strings"
	"testing"
)

func TestInstallJobRejectsUnsafePackagePaths(t *testing.T) {
	for _, name := range []string{"../outside-setup.exe", `C:\private-setup.exe`, "Kern-0.3.0-windows-amd64-setup.exe"} {
		// A recovery record is local input too; only the single selected release's
		// exact package name is eligible for execution or later cache removal.
		want := name == "Kern-0.3.0-windows-amd64-setup.exe"
		got := validInstallerCandidate(Candidate{Version: "0.3.0", Name: name, ReleaseURL: "https://github.com/lyone0x/kern/releases/tag/v0.3.0", Size: 50, Digest: "sha256:" + strings.Repeat("a", 64)})
		if got != want {
			t.Fatalf("name=%q valid=%v", name, got)
		}
	}
}
