package update

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestInstallationBackupRestoresOnlyOwnedFilesAfterPartialCommit(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(map[bool]string{false: "success", true: "partial failure"}[fail], func(t *testing.T) {
			installed := t.TempDir()
			work := t.TempDir()
			for name, body := range map[string]string{"kern.exe": "old gui", "kern-cli.exe": "old cli", "uninstall.exe": "old uninstaller", "my-note.md": "human note", "data/config.json": "human settings"} {
				target := filepath.Join(installed, name)
				os.MkdirAll(filepath.Dir(target), 0700)
				os.WriteFile(target, []byte(body), 0600)
			}
			if e := WriteInstalledManifest(context.Background(), installed, []string{"kern.exe", "kern-cli.exe", "uninstall.exe"}); e != nil {
				t.Fatal(e)
			}
			backup, e := BackupInstallation(t.Context(), installed, work)
			if e != nil {
				t.Fatal(e)
			}
			os.WriteFile(filepath.Join(installed, "kern.exe"), []byte("new gui"), 0600)
			if fail {
				os.Remove(filepath.Join(installed, "kern-cli.exe"))
				if e = backup.Restore(t.Context()); e != nil {
					t.Fatal(e)
				}
				for name, want := range map[string]string{"kern.exe": "old gui", "kern-cli.exe": "old cli", "my-note.md": "human note", "data/config.json": "human settings"} {
					actual, _ := os.ReadFile(filepath.Join(installed, name))
					if string(actual) != want {
						t.Fatalf("%s=%q", name, actual)
					}
				}
				if e = backup.Restore(t.Context()); e != nil {
					t.Fatal("restore is not retryable", e)
				}
			} else {
				actual, _ := os.ReadFile(filepath.Join(installed, "kern.exe"))
				if string(actual) != "new gui" {
					t.Fatal("backup modified installation")
				}
			}
		})
	}
}
func TestBackupRejectsPathsAndModifiedRecoveryBytes(t *testing.T) {
	dir, work := t.TempDir(), t.TempDir()
	for _, name := range []string{"../note.md", `C:\private.md`, "data/config.json", "user.md"} {
		if e := WriteInstalledManifest(t.Context(), dir, []string{name}); e == nil {
			t.Fatal("accepted", name)
		}
	}
	os.WriteFile(filepath.Join(dir, "kern.exe"), []byte("old"), 0600)
	if e := WriteInstalledManifest(t.Context(), dir, []string{"kern.exe"}); e != nil {
		t.Fatal(e)
	}
	backup, e := BackupInstallation(t.Context(), dir, work)
	if e != nil {
		t.Fatal(e)
	}
	os.WriteFile(filepath.Join(work, "backup", "kern.exe"), []byte("bad"), 0600)
	os.WriteFile(filepath.Join(dir, "kern.exe"), []byte("current"), 0600)
	if e = backup.Restore(t.Context()); e == nil {
		t.Fatal("corrupt backup restored")
	}
	actual, _ := os.ReadFile(filepath.Join(dir, "kern.exe"))
	if string(actual) != "current" {
		t.Fatal("restoration started before backup validation")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, e = BackupInstallation(ctx, dir, t.TempDir()); !errors.Is(e, context.Canceled) {
		t.Fatal(e)
	}
}
