//go:build !windows

package update

import (
	"context"
	"github.com/lyone0x/kern/internal/errs"
)

type PreparedInstall struct{}

func (m *Manager) PrepareInstallation(context.Context, string, string, int) (*PreparedInstall, error) {
	return nil, errs.New("UNSUPPORTED", "当前平台不支持安装更新。", nil)
}
func (*PreparedInstall) Cancel() {}
func (*PreparedInstall) Launch(context.Context) error {
	return errs.New("UNSUPPORTED", "当前平台不支持安装更新。", nil)
}
func RecoverInterruptedInstallation(string, string, string) (bool, error) { return false, nil }
func installOutcome(string) (string, string)                              { return "", "" }
func RunRecoveryHelper(string) error                                      { return nil }
func RunInstallerHelper(string) error {
	return errs.New("UNSUPPORTED", "当前平台不支持安装更新。", nil)
}
func ConfirmInstallation(string, string, string) error     { return nil }
func CheckUpdateConfirmation(string, string, string) error { return nil }
