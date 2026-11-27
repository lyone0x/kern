package platform

import (
	"fmt"
	"os/exec"
	"path/filepath"
	"runtime"
	"unsafe"

	"github.com/lyone0x/kern/internal/errs"
	"golang.org/x/sys/windows"
)

var shell32 = windows.NewLazySystemDLL("shell32.dll")
var shellFileOperation = shell32.NewProc("SHFileOperationW")

type shellOperation struct {
	Window        uintptr
	Operation     uint32
	From          *uint16
	To            *uint16
	Flags         uint16
	Aborted       int32
	Mappings      uintptr
	ProgressTitle *uint16
}

func Trash(path string) error {
	// Remote volumes cannot provide the local Windows Recycle Bin.
	volume := filepath.VolumeName(path) + `\`
	volumePtr, err := windows.UTF16PtrFromString(volume)
	if err != nil {
		return err
	}
	if windows.GetDriveType(volumePtr) != windows.DRIVE_FIXED {
		return errs.New("SAVE_FAILED", "此位置不支持系统回收站，文件未删除。", nil)
	}
	source, err := windows.UTF16FromString(path)
	if err != nil {
		return err
	}
	source = append(source, 0) // SHFileOperation expects a double-NUL terminated list.
	// FOF_WANTNUKEWARNING overrides NOCONFIRMATION if recycling is impossible;
	// never permit Shell's silent fallback to permanent deletion.
	const allowUndo, noConfirmation, silent, noErrorUI, wantNukeWarning = 0x0040, 0x0010, 0x0004, 0x0400, 0x4000
	operation := shellOperation{Operation: 3, From: &source[0], Flags: allowUndo | noConfirmation | silent | noErrorUI | wantNukeWarning}
	code, _, _ := shellFileOperation.Call(uintptr(unsafe.Pointer(&operation)))
	runtime.KeepAlive(source)
	if code != 0 || operation.Aborted != 0 {
		return errs.New("SAVE_FAILED", "移入回收站未完成，原文件未被永久删除。", fmt.Sprintf("shell=%d aborted=%d", code, operation.Aborted))
	}
	return nil
}
func Reveal(path string) error {
	return errs.Wrap(exec.Command("explorer.exe", "/select,", path).Start(), "OPEN_FAILED", "无法打开资源管理器。")
}
func RenameEntry(from, to string) error {
	source, err := windows.UTF16PtrFromString(from)
	if err != nil {
		return err
	}
	target, err := windows.UTF16PtrFromString(to)
	if err != nil {
		return err
	}
	return windows.MoveFileEx(source, target, windows.MOVEFILE_WRITE_THROUGH)
}
