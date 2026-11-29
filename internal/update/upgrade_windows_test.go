//go:build windows

package update

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/windows/registry"
)

func TestInsufficientDiskAndUnavailableDirectoryNeverStartInstall(t *testing.T) {
	keyName := fmt.Sprintf(`Software\KernInstallerTest\space-%d`, time.Now().UnixNano())
	key, _, err := registry.CreateKey(registry.CURRENT_USER, keyName, registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		t.Fatal(err)
	}
	defer registry.DeleteKey(registry.CURRENT_USER, keyName)
	defer key.Close()
	installed, work := t.TempDir(), t.TempDir()
	if err = key.SetStringValue("InstallDir", installed); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"kern.exe", "kern-cli.exe", "uninstall.exe"} {
		if err = os.WriteFile(filepath.Join(installed, name), []byte("old program"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(executable)
	if err != nil {
		t.Fatal(err)
	}
	name := "Kern-0.3.1-windows-amd64-setup.exe"
	packagePath := filepath.Join(t.TempDir(), name)
	if err = os.WriteFile(packagePath, body, 0700); err != nil {
		t.Fatal(err)
	}
	job := &InstallJob{Directory: installed, Registration: keyName, Package: packagePath, work: work, Phase: "prepared", Candidate: Candidate{Version: "0.3.1", Name: name, Size: int64(len(body)), Digest: fmt.Sprintf("sha256:%x", sha256.Sum256(body))}}
	original := installationDiskSpace
	defer func() { installationDiskSpace = original }()
	for _, check := range []struct {
		name      string
		available uint64
		err       error
	}{{"low space", 1, nil}, {"access denied", 0, os.ErrPermission}} {
		t.Run(check.name, func(t *testing.T) {
			installationDiskSpace = func(string) (uint64, error) { return check.available, check.err }
			if err = job.apply(t.Context()); err == nil {
				t.Fatal("started installation")
			}
			if job.Phase != "prepared" {
				t.Fatal("changed phase", job.Phase)
			}
			actual, _ := os.ReadFile(filepath.Join(installed, "kern.exe"))
			if string(actual) != "old program" {
				t.Fatal("changed installed executable")
			}
			if _, err = os.Stat(filepath.Join(work, "backup")); !os.IsNotExist(err) {
				t.Fatal("began backup", err)
			}
		})
	}
}
