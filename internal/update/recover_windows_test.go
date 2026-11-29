//go:build windows

package update

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRecoveryPrunesCompletedJobsWithoutBlockingStartup(t *testing.T) {
	data, program := t.TempDir(), t.TempDir()
	for _, letter := range "abcdef" {
		nonce := strings.Repeat(string(letter), 24)
		job := &InstallJob{Data: data, Directory: program, Registration: `Software\KernInstallerTest\prune`, Nonce: nonce, Phase: "completed", Language: "1033", Candidate: Candidate{Version: "0.3.0", Name: "Kern-0.3.0-windows-amd64-setup.exe", Size: 50, Digest: "sha256:" + strings.Repeat("a", 64), ReleaseURL: "https://github.com/lyone0x/kern/releases/tag/v0.3.0"}}
		job.Package = filepath.Join(data, "updates", job.Candidate.Name)
		job.work = filepath.Join(data, "updates", "install-"+nonce)
		if err := os.MkdirAll(job.work, 0700); err != nil {
			t.Fatal(err)
		}
		if err := job.save(); err != nil {
			t.Fatal(err)
		}
	}
	recovering, err := RecoverInterruptedInstallation(filepath.Join(program, "kern.exe"), data, "")
	if err != nil || recovering {
		t.Fatal(recovering, err)
	}
	entries, err := os.ReadDir(filepath.Join(data, "updates"))
	if err != nil || len(entries) != 3 {
		t.Fatal(len(entries), err)
	}
}

func TestMissingJobWithExistingBackupFailsClosed(t *testing.T) {
	data := t.TempDir()
	work := filepath.Join(data, "updates", "install-"+strings.Repeat("x", 24))
	if err := os.MkdirAll(work, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(work, "backup.json"), []byte("preserve recovery evidence"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := RecoverInterruptedInstallation(filepath.Join(t.TempDir(), "kern.exe"), data, ""); err == nil {
		t.Fatal("opened unknown partial installation")
	}
}
