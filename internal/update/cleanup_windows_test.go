//go:build windows

package update

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTerminalBackupCleanupKeepsUserFilesAndIncompleteRecovery(t *testing.T) {
	data := t.TempDir()
	makeJob := func(n int, phase string) *InstallJob {
		nonce := strings.Repeat(string(rune('a'+n)), 24)
		job := &InstallJob{Data: data, Directory: filepath.Join(data, "program"), Registration: `Software\KernInstallerTest\cleanup`, Nonce: nonce, Phase: phase, Language: "2052", Candidate: Candidate{Version: "0.3.0", Name: "Kern-0.3.0-windows-amd64-setup.exe", Size: 50, Digest: "sha256:" + strings.Repeat("a", 64), ReleaseURL: "https://github.com/lyone0x/kern/releases/tag/v0.3.0"}}
		job.Package = filepath.Join(data, "updates", job.Candidate.Name)
		job.work = filepath.Join(data, "updates", "install-"+nonce)
		if err := os.MkdirAll(filepath.Join(job.work, "backup"), 0700); err != nil {
			t.Fatal(err)
		}
		if err := job.save(); err != nil {
			t.Fatal(err)
		}
		timestamp := time.Now().Add(time.Duration(n) * time.Second)
		if err := os.Chtimes(filepath.Join(job.work, "job.json"), timestamp, timestamp); err != nil {
			t.Fatal(err)
		}
		return job
	}
	unfinished := makeJob(0, "restore-failed")
	if err := os.WriteFile(filepath.Join(unfinished.work, "backup", "kern.exe"), []byte("recoverable"), 0600); err != nil {
		t.Fatal(err)
	}
	var completed []*InstallJob
	for i := 1; i <= 5; i++ {
		completed = append(completed, makeJob(i, "completed"))
	}
	protected := completed[0]
	unknown := filepath.Join(protected.work, "backup", "personal-note.md")
	if err := os.WriteFile(unknown, []byte("user note"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, job := range completed {
		if err := os.WriteFile(filepath.Join(job.work, "backup", "kern.exe"), []byte("old binary"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := cleanInstallBackup(job); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(filepath.Join(job.work, "backup", "kern.exe")); !os.IsNotExist(err) {
			t.Fatal("backup executable remains", err)
		}
	}
	for _, file := range []string{unknown, filepath.Join(protected.work, "job.json"), filepath.Join(unfinished.work, "backup", "kern.exe"), filepath.Join(unfinished.work, "job.json")} {
		if _, err := os.Stat(file); err != nil {
			t.Fatal("deleted protected content", file, err)
		}
	}
	if _, err := os.Stat(completed[1].work); !os.IsNotExist(err) {
		t.Fatal("old empty outcome not removed", err)
	}
}

func TestAbandonedPreparedUpdateDoesNotBlockEditor(t *testing.T) {
	data := t.TempDir()
	exe := filepath.Join(t.TempDir(), "kern.exe")
	nonce := strings.Repeat("z", 24)
	job := &InstallJob{Data: data, Directory: filepath.Dir(exe), Registration: `Software\KernInstallerTest\abandoned`, Nonce: nonce, Phase: "prepared", Language: "2052", Candidate: Candidate{Version: "0.3.0", Name: "Kern-0.3.0-windows-amd64-setup.exe", Size: 50, Digest: "sha256:" + strings.Repeat("a", 64), ReleaseURL: "https://github.com/lyone0x/kern/releases/tag/v0.3.0"}}
	job.Package = filepath.Join(data, "updates", job.Candidate.Name)
	job.work = filepath.Join(data, "updates", "install-"+nonce)
	if err := os.MkdirAll(job.work, 0700); err != nil {
		t.Fatal(err)
	}
	if err := job.save(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(job.work, "helper.exe"), []byte("unused"), 0600); err != nil {
		t.Fatal(err)
	}
	recovering, err := RecoverInterruptedInstallation(exe, data, "")
	if err != nil || recovering {
		t.Fatal(recovering, err)
	}
	restored, err := loadInstallJob(filepath.Join(job.work, "job.json"))
	if err != nil || restored.Phase != "failed" {
		t.Fatal(restored, err)
	}
	if _, err = os.Stat(filepath.Join(job.work, "helper.exe")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}
