//go:build windows

package update

import (
	"os"
	"path/filepath"

	"github.com/lyone0x/kern/internal/platform"
	"golang.org/x/sys/windows/registry"
)

func InstallationKind(executable string) string {
	return installationKind(executable, `Software\Kern\Setup`)
}
func installationKind(executable, registration string) string {
	dir := filepath.Dir(executable)
	if st, e := os.Stat(filepath.Join(dir, "data")); e == nil && st.IsDir() {
		return "portable"
	}
	if _, e := os.Stat(filepath.Join(dir, "portable.flag")); e == nil {
		return "portable"
	}
	key, e := registry.OpenKey(registry.CURRENT_USER, registration, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if e != nil {
		return "standalone"
	}
	defer key.Close()
	installed, _, e := key.GetStringValue("InstallDir")
	if e != nil {
		return "standalone"
	}
	actual, e := platform.Canonical(dir)
	if e != nil {
		return "standalone"
	}
	target, e := platform.Canonical(installed)
	if e != nil {
		return "standalone"
	}
	if platform.Key(actual) != platform.Key(target) {
		return "standalone"
	}
	if _, e = os.Stat(filepath.Join(actual, "uninstall.exe")); e != nil {
		return "standalone"
	}
	return "installed"
}
