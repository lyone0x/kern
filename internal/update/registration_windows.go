//go:build windows

package update

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"github.com/lyone0x/kern/internal/platform"
	"golang.org/x/sys/windows/registry"
)

type registryValue struct {
	Name string `json:"name"`
	Type uint32 `json:"type"`
	Data []byte `json:"data"`
}
type registration struct {
	Keys  map[string][]registryValue `json:"keys"`
	Links map[string][]byte          `json:"links"`
}

func registrationKeys(key string) []string {
	uninstall := `Software\Microsoft\Windows\CurrentVersion\Uninstall\Kern`
	if key != `Software\Kern\Setup` {
		uninstall = `Software\Microsoft\Windows\CurrentVersion\Uninstall\KernInstallerTest-` + filepath.Base(key)
	}
	return []string{key, uninstall}
}
func snapshotRegistration(directory, work, key string) error {
	saved := registration{Keys: map[string][]registryValue{}, Links: map[string][]byte{}}
	for _, path := range registrationKeys(key) {
		k, e := registry.OpenKey(registry.CURRENT_USER, path, registry.QUERY_VALUE|registry.WOW64_64KEY)
		if e != nil {
			return e
		}
		names, e := k.ReadValueNames(-1)
		if e != nil {
			k.Close()
			return e
		}
		for _, name := range names {
			n, typ, e := k.GetValue(name, nil)
			if e != nil {
				k.Close()
				return e
			}
			if n > 1<<16 {
				k.Close()
				return fmt.Errorf("registry value too large")
			}
			raw := make([]byte, n)
			_, _, e = k.GetValue(name, raw)
			if e != nil {
				k.Close()
				return e
			}
			saved.Keys[path] = append(saved.Keys[path], registryValue{name, typ, raw})
		}
		k.Close()
	}
	for _, link := range shellLinks(key) {
		raw, e := os.ReadFile(link)
		if e != nil && !os.IsNotExist(e) {
			return e
		}
		saved.Links[link] = raw
	}
	raw, e := json.Marshal(saved)
	if e != nil {
		return e
	}
	return os.WriteFile(filepath.Join(work, "registration.json"), raw, 0600)
}
func shellLinks(key string) []string {
	if key != `Software\Kern\Setup` {
		k, e := registry.OpenKey(registry.CURRENT_USER, key, registry.QUERY_VALUE)
		if e != nil {
			return nil
		}
		defer k.Close()
		shell, _, _ := k.GetStringValue("TestShellRoot")
		if shell == "" {
			return nil
		}
		return []string{filepath.Join(shell, "Desktop", "Kern.lnk"), filepath.Join(shell, "Programs", "Kern", "Kern.lnk")}
	}
	// Shell folders may be redirected (OneDrive or enterprise profiles).
	var links []string
	for _, item := range []struct {
		name   string
		suffix string
	}{{"Desktop", "Kern.lnk"}, {"Programs", `Kern\Kern.lnk`}} {
		k, e := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders`, registry.QUERY_VALUE)
		if e != nil {
			continue
		}
		dir, _, e := k.GetStringValue(item.name)
		k.Close()
		if e == nil {
			links = append(links, filepath.Join(dir, item.suffix))
		}
	}
	return links
}
func restoreRegistration(work, key string) error {
	raw, e := os.ReadFile(filepath.Join(work, "registration.json"))
	if e != nil {
		return e
	}
	var saved registration
	if len(raw) > 1<<20 || json.Unmarshal(raw, &saved) != nil {
		return fmt.Errorf("invalid registration backup")
	}
	for _, path := range registrationKeys(key) {
		values, ok := saved.Keys[path]
		if !ok {
			return fmt.Errorf("missing registration backup")
		}
		k, _, e := registry.CreateKey(registry.CURRENT_USER, path, registry.SET_VALUE|registry.QUERY_VALUE|registry.WOW64_64KEY)
		if e != nil {
			return e
		}
		names, e := k.ReadValueNames(-1)
		if e != nil {
			k.Close()
			return e
		}
		for _, name := range names {
			if e = k.DeleteValue(name); e != nil {
				k.Close()
				return e
			}
		}
		for _, v := range values {
			if e = platform.SetRegistryBytes(k, v.Name, v.Type, v.Data); e != nil {
				k.Close()
				return e
			}
		}
		k.Close()
	}
	for _, link := range shellLinks(key) {
		body, ok := saved.Links[link]
		if !ok {
			return fmt.Errorf("missing shortcut backup")
		}
		if body == nil {
			if e = os.Remove(link); e != nil && !os.IsNotExist(e) {
				return e
			}
		} else {
			if e = os.MkdirAll(filepath.Dir(link), 0700); e != nil {
				return e
			}
			if e = os.WriteFile(link, body, 0600); e != nil {
				return e
			}
		}
	}
	return nil
}
func installedVersion(key string) (string, error) {
	k, e := registry.OpenKey(registry.CURRENT_USER, key, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if e != nil {
		return "", e
	}
	defer k.Close()
	v, _, e := k.GetStringValue("Version")
	return v, e
}
func installedLanguage(key string) string {
	k, e := registry.OpenKey(registry.CURRENT_USER, key, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if e != nil {
		return "1033"
	}
	defer k.Close()
	v, _, _ := k.GetStringValue("Language")
	if v != "2052" {
		return "1033"
	}
	return v
}
