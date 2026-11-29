//go:build windows

package update

import (
	"context"
	"crypto/sha256"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

// A restart after an interrupted commit hands recovery to the saved helper and
// exits before opening a workspace. The helper can replace this loaded image
// only after it observes our exit.
func RecoverInterruptedInstallation(exe, data, nonce string) (bool, error) {
	if nonce != "" {
		return false, nil
	}
	if e := platform.CheckInstallationUpdate(exe); e != nil {
		return false, e
	}
	entries, e := os.ReadDir(filepath.Join(data, "updates"))
	if os.IsNotExist(e) {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "install-") {
			continue
		}
		work := filepath.Join(data, "updates", entry.Name())
		j, e := loadInstallJob(filepath.Join(work, "job.json"))
		// Terminal cleanup can remove a later entry from this directory snapshot.
		// A directory created before its first job record never touched installation.
		if os.IsNotExist(e) {
			_, backupErr := os.Stat(filepath.Join(work, "backup.json"))
			_, registrationErr := os.Stat(filepath.Join(work, "registration.json"))
			if os.IsNotExist(backupErr) && os.IsNotExist(registrationErr) {
				continue
			}
		}
		if e != nil {
			return false, e
		}
		if platform.Key(j.Directory) != platform.Key(filepath.Dir(exe)) {
			continue
		}
		if j.Phase == "verifying" {
			if raw, e := os.ReadFile(filepath.Join(work, "confirmed")); e == nil && string(raw) == j.Candidate.Version {
				j.Phase = "completed"
				j.Message = "已更新至 " + j.Candidate.Version
				if e = j.save(); e != nil {
					return false, e
				}
			}
		}
		if j.Phase != "installing" && j.Phase != "verifying" && j.Phase != "restore-failed" {
			if j.Phase == "prepared" || j.Phase == "cancelled" {
				j.Phase = "failed"
				j.Message = "更新尚未开始，原版本已保留。"
				if e = j.save(); e != nil {
					return false, e
				}
			}
			if j.Phase == "completed" || j.Phase == "failed" {
				_ = cleanInstallBackup(j)
			}
			continue
		}
		helper := filepath.Join(work, "helper.exe")
		raw, e := os.ReadFile(helper)
		if e != nil {
			return false, e
		}
		if fmt.Sprintf("sha256:%x", sha256.Sum256(raw)) != j.HelperHash {
			return false, errs.New("UPDATE_BACKUP", "更新恢复程序损坏，备份已保留，请重新安装完整版本。", nil)
		}
		release, e := platform.ClaimInstallationUpdate(j.Directory)
		if e != nil {
			return false, e
		}
		defer release()
		j.Parent = uint32(os.Getpid())
		if e = j.save(); e != nil {
			return false, e
		}
		_ = os.Remove(filepath.Join(work, "helper-ready"))
		_ = os.Remove(filepath.Join(work, "cancel"))
		command := exec.Command(helper, "--recover-update", filepath.Join(work, "job.json"))
		command.SysProcAttr = &windowsSysProcAttr
		if e = command.Start(); e != nil {
			return false, e
		}
		timer := time.NewTicker(40 * time.Millisecond)
		defer timer.Stop()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		for {
			select {
			case <-ctx.Done():
				return false, errs.New("UPDATE_TIMEOUT", "更新恢复未启动，备份已保留。", nil)
			case <-timer.C:
				if raw, e := os.ReadFile(filepath.Join(work, "helper-ready")); e == nil && string(raw) == j.Nonce {
					return true, nil
				}
			}
		}
	}
	return false, nil
}
func installOutcome(data string) (string, string) {
	entries, e := os.ReadDir(filepath.Join(data, "updates"))
	if e != nil {
		return "", ""
	}
	var selected *InstallJob
	var latest time.Time
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "install-") {
			continue
		}
		path := filepath.Join(data, "updates", entry.Name(), "job.json")
		info, e := os.Stat(path)
		if e != nil || info.ModTime().Before(latest) {
			continue
		}
		job, e := loadInstallJob(path)
		if e != nil {
			continue
		}
		if job.Phase == "completed" || job.Phase == "failed" || job.Phase == "restore-failed" {
			latest = info.ModTime()
			selected = job
		}
	}
	if selected == nil {
		return "", ""
	}
	if selected.Phase == "completed" {
		return "updated", selected.Message
	}
	return "error", selected.Message
}
