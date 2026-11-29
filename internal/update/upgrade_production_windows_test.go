//go:build windows && production

package update

import (
	"os"
	"path/filepath"
	"testing"
)

func TestProductionHasNoUpdateInterruptionHook(t *testing.T) {
	t.Setenv("KERN_TEST_UPDATE_CHECKPOINT", "before-install")
	job := &InstallJob{Registration: `Software\KernInstallerTest\production-check`, DebugPort: 9274, work: t.TempDir()}
	if err := installationCheckpoint(t.Context(), job, "before-install"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(job.work, "checkpoint")); !os.IsNotExist(err) {
		t.Fatal("production reads fixture", err)
	}
}
