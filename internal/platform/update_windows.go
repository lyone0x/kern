//go:build windows

package platform

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unsafe"

	"github.com/lyone0x/kern/internal/errs"
	"golang.org/x/sys/windows"
)

func updateMutex(directory string) (*uint16, error) {
	user, _, e := UserIdentity()
	if e != nil {
		return nil, e
	}
	key := sha256.Sum256([]byte(strings.ToLower(filepath.Clean(directory))))
	return windows.UTF16PtrFromString(fmt.Sprintf(`Local\Kern.Update.%s.%x`, user, key[:12]))
}
func ClaimInstallationUpdate(directory string) (func(), error) {
	name, e := updateMutex(directory)
	if e != nil {
		return nil, e
	}
	handle, e := windows.CreateMutex(nil, false, name)
	if e != nil {
		if handle != 0 {
			windows.CloseHandle(handle)
		}
		if errors.Is(e, windows.ERROR_ALREADY_EXISTS) {
			return nil, errs.New("UPDATE_BUSY", "程序正在更新，请稍后重试。", nil)
		}
		return nil, e
	}
	return func() { windows.CloseHandle(handle) }, nil
}
func HoldInstallationUpdate(directory string) (func(), error) {
	name, e := updateMutex(directory)
	if e != nil {
		return nil, e
	}
	handle, e := windows.OpenMutex(windows.SYNCHRONIZE, false, name)
	if e != nil {
		return nil, e
	}
	return func() { windows.CloseHandle(handle) }, nil
}
func CheckInstallationUpdate(executable string) error {
	name, e := updateMutex(filepath.Dir(executable))
	if e != nil {
		return e
	}
	handle, e := windows.OpenMutex(windows.SYNCHRONIZE, false, name)
	if e == nil {
		windows.CloseHandle(handle)
		return errs.New("UPDATE_BUSY", "Kern 正在更新，请稍后重新打开。", nil)
	}
	if errors.Is(e, windows.ERROR_FILE_NOT_FOUND) {
		return nil
	}
	return e
}

// Existing CLI/MCP processes hold a loaded image; test write access before any
// application file is changed. No process is terminated to obtain this access.
func CheckExecutableAvailable(path string) error {
	name, e := windows.UTF16PtrFromString(path)
	if e != nil {
		return e
	}
	handle, e := windows.CreateFile(name, windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING, 0, 0)
	if e != nil {
		return errs.New("UPDATE_BUSY", "请先关闭正在使用 Kern 的 CLI/MCP 会话，再重试更新。", nil)
	}
	return windows.CloseHandle(handle)
}

// Keep the verified file immutable from the final hash check through execution.
func ReadLocked(path string) (*os.File, error) {
	name, e := windows.UTF16PtrFromString(path)
	if e != nil {
		return nil, e
	}
	handle, e := windows.CreateFile(name, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if e != nil {
		return nil, e
	}
	return os.NewFile(uintptr(handle), path), nil
}
func WaitProcess(ctxDone <-chan struct{}, pid uint32) error {
	handle, e := windows.OpenProcess(windows.SYNCHRONIZE, false, pid)
	if errors.Is(e, windows.ERROR_INVALID_PARAMETER) {
		return nil
	}
	if e != nil {
		return e
	}
	defer windows.CloseHandle(handle)
	for {
		select {
		case <-ctxDone:
			return errs.New("UPDATE_TIMEOUT", "等待编辑器退出超时，未开始安装。", nil)
		default:
		}
		status, e := windows.WaitForSingleObject(handle, 100)
		if e != nil {
			return e
		}
		if status == windows.WAIT_OBJECT_0 {
			return nil
		}
	}
}
func ProcessAlive(pid uint32) bool {
	handle, e := windows.OpenProcess(windows.SYNCHRONIZE, false, pid)
	if e != nil {
		return false
	}
	defer windows.CloseHandle(handle)
	status, _ := windows.WaitForSingleObject(handle, 0)
	return status == uint32(windows.WAIT_TIMEOUT)
}
func AvailableDiskBytes(directory string) (uint64, error) {
	name, e := windows.UTF16PtrFromString(directory)
	if e != nil {
		return 0, e
	}
	var available uint64
	proc := windows.NewLazySystemDLL("kernel32.dll").NewProc("GetDiskFreeSpaceExW")
	result, _, e := proc.Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&available)), 0, 0)
	if result == 0 {
		return 0, e
	}
	return available, nil
}
