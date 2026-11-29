//go:build windows

package platform

import (
	"io/fs"
	"syscall"
)

// Hidden uses the attributes already read by os.Stat/DirEntry.Info, including
// os.Root-relative entries. It never follows a second absolute path.
func Hidden(info fs.FileInfo) bool {
	data, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return ok && data.FileAttributes&syscall.FILE_ATTRIBUTE_HIDDEN != 0
}
