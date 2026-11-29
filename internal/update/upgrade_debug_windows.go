//go:build windows && !production

package update

import (
	"context"
	"os"
	"path/filepath"
	"time"

	"github.com/lyone0x/kern/internal/errs"
)

// Deterministic interruptions exist only in explicitly isolated development
// installs. Production code does not read these variables or pause files.
func installationCheckpoint(ctx context.Context, j *InstallJob, phase string) error {
	if j.DebugPort < 1024 || j.Registration == `Software\Kern\Setup` {
		return nil
	}
	target := os.Getenv("KERN_TEST_UPDATE_CHECKPOINT")
	if target != phase {
		return nil
	}
	if e := os.WriteFile(filepath.Join(j.work, "checkpoint"), []byte(phase), 0600); e != nil {
		return e
	}
	ticker := time.NewTicker(40 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			if _, e := os.Stat(filepath.Join(j.work, "continue")); e == nil {
				return nil
			}
			if _, e := os.Stat(filepath.Join(j.work, "fail")); e == nil {
				return errs.New("UPDATE_TEST_FAILURE", "隔离安装在提交后注入失败。", nil)
			}
		}
	}
}
