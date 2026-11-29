//go:build windows

package update

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Only exact program backup names and transaction files are removed. Unknown
// files in an update directory are preserved; no recursive directory deletion.
func cleanInstallBackup(j *InstallJob) error {
	dir := filepath.Join(j.work, "backup")
	root, e := installationRoot(dir)
	if e != nil && !os.IsNotExist(e) {
		return e
	}
	if e == nil {
		var dirs []string
		for _, name := range ownedFiles {
			if info, statErr := root.Stat(name); statErr == nil && info.IsDir() {
				continue
			}
			if e = root.Remove(name); e != nil && !os.IsNotExist(e) {
				root.Close()
				return e
			}
			for parent := filepath.Dir(name); parent != "."; parent = filepath.Dir(parent) {
				dirs = append(dirs, parent)
			}
		}
		sort.Slice(dirs, func(a, b int) bool { return len(dirs[a]) > len(dirs[b]) })
		for _, parent := range dirs {
			_ = root.Remove(parent)
		}
		root.Close()
		_ = os.Remove(dir)
	}
	for _, name := range []string{"backup.json", "registration.json", "helper.exe", "helper-ready", "cancel", "checkpoint", "continue", "fail"} {
		if e = os.Remove(filepath.Join(j.work, name)); e != nil && !os.IsNotExist(e) {
			return e
		}
	}
	// Keep the small outcome for the next window; retain at most the three most
	// recent terminal outcomes. Incomplete recovery directories are never pruned.
	entries, e := os.ReadDir(filepath.Join(j.Data, "updates"))
	if e != nil {
		return e
	}
	type outcome struct {
		path string
		time int64
	}
	var completed []outcome
	packageInUse := false
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "install-") {
			continue
		}
		path := filepath.Join(j.Data, "updates", entry.Name(), "job.json")
		other, e := loadInstallJob(path)
		if e == nil && other.Package == j.Package && other.Phase != "completed" && other.Phase != "failed" {
			packageInUse = true
		}
		if e != nil || other.Phase != "completed" && other.Phase != "failed" {
			continue
		}
		info, e := os.Stat(path)
		if e == nil {
			completed = append(completed, outcome{path, info.ModTime().UnixNano()})
		}
	}
	if !packageInUse {
		cache, err := installationRoot(filepath.Join(j.Data, "updates"))
		if err == nil {
			if info, statErr := cache.Stat(j.Candidate.Name); statErr == nil && info.Mode().IsRegular() {
				_ = cache.Remove(j.Candidate.Name)
			}
			cache.Close()
		}
	}
	sort.Slice(completed, func(a, b int) bool { return completed[a].time > completed[b].time })
	for _, old := range completed[min(3, len(completed)):] {
		entries, err := os.ReadDir(filepath.Dir(old.path))
		if err != nil {
			continue
		}
		clean := true
		for _, entry := range entries {
			if entry.Name() != "job.json" && entry.Name() != "confirmed" {
				clean = false
				break
			}
		}
		if clean {
			_ = os.Remove(filepath.Join(filepath.Dir(old.path), "confirmed"))
			_ = os.Remove(old.path)
			_ = os.Remove(filepath.Dir(old.path))
		}
	}
	return nil
}
