//go:build windows

package update

import (
	"fmt"
	"golang.org/x/sys/windows/registry"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestInstallationRequiresMatchingRegisteredDirectory(t *testing.T) {
	registration := fmt.Sprintf(`Software\KernInstallerTest\update-%d`, time.Now().UnixNano())
	key, _, e := registry.CreateKey(registry.CURRENT_USER, registration, registry.SET_VALUE|registry.WOW64_64KEY)
	if e != nil {
		t.Fatal(e)
	}
	defer registry.DeleteKey(registry.CURRENT_USER, registration)
	defer key.Close()
	dir := t.TempDir()
	exe := filepath.Join(dir, "kern.exe")
	if e = key.SetStringValue("InstallDir", dir); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(dir, "uninstall.exe"), []byte("MZ"), 0600); e != nil {
		t.Fatal(e)
	}
	if got := installationKind(exe, registration); got != "installed" {
		t.Fatal(got)
	}
	if got := installationKind(filepath.Join(t.TempDir(), "kern.exe"), registration); got != "standalone" {
		t.Fatal("copy inherited registration", got)
	}
	if e = os.Mkdir(filepath.Join(dir, "data"), 0700); e != nil {
		t.Fatal(e)
	}
	if got := installationKind(exe, registration); got != "portable" {
		t.Fatal("portable override ignored", got)
	}
}

func TestUnregisteredCopiesAndPortableDetection(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "kern.exe")
	if got := InstallationKind(exe); got != "standalone" {
		t.Fatal(got)
	}
	os.WriteFile(filepath.Join(dir, "uninstall.exe"), []byte("MZ"), 0600)
	if got := InstallationKind(exe); got != "standalone" {
		t.Fatal("uninstaller alone grants installed kind", got)
	}
	os.WriteFile(filepath.Join(dir, "portable.flag"), nil, 0600)
	if got := InstallationKind(exe); got != "portable" {
		t.Fatal(got)
	}
	os.Remove(filepath.Join(dir, "portable.flag"))
	os.Mkdir(filepath.Join(dir, "data"), 0700)
	if got := InstallationKind(exe); got != "portable" {
		t.Fatal(got)
	}
}
