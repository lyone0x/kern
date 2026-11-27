//go:build !windows

package platform

import "github.com/lyone0x/kern/internal/errs"

func Trash(string) error {
	return errs.New("UNSUPPORTED", "系统回收站仅在 Windows 上可用。", nil)
}
func Reveal(string) error {
	return errs.New("UNSUPPORTED", "资源管理器仅在 Windows 上可用。", nil)
}
func RenameEntry(string, string) error {
	return errs.New("UNSUPPORTED", "文件管理仅在 Windows 上可用。", nil)
}
