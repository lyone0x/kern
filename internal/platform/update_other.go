//go:build !windows

package platform

import (
	"github.com/lyone0x/kern/internal/errs"
	"os"
)

func ClaimInstallationUpdate(string) (func(), error) {
	return nil, errs.New("UNSUPPORTED", "当前平台不支持安装更新。", nil)
}
func HoldInstallationUpdate(string) (func(), error) {
	return nil, errs.New("UNSUPPORTED", "当前平台不支持安装更新。", nil)
}
func CheckInstallationUpdate(string) error     { return nil }
func CheckExecutableAvailable(string) error    { return nil }
func ReadLocked(path string) (*os.File, error) { return os.Open(path) }
func WaitProcess(<-chan struct{}, uint32) error {
	return errs.New("UNSUPPORTED", "当前平台不支持安装更新。", nil)
}
func ProcessAlive(uint32) bool { return false }
func AvailableDiskBytes(string) (uint64, error) {
	return 0, errs.New("UNSUPPORTED", "当前平台不支持安装更新。", nil)
}
