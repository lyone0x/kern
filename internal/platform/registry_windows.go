//go:build windows

package platform

import (
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"unsafe"
)

func SetRegistryBytes(key registry.Key, name string, kind uint32, raw []byte) error {
	ptr, e := windows.UTF16PtrFromString(name)
	if e != nil {
		return e
	}
	var data *byte
	if len(raw) > 0 {
		data = &raw[0]
	}
	result, _, _ := windows.NewLazySystemDLL("advapi32.dll").NewProc("RegSetValueExW").Call(uintptr(key), uintptr(unsafe.Pointer(ptr)), 0, uintptr(kind), uintptr(unsafe.Pointer(data)), uintptr(len(raw)))
	if result != 0 {
		return windows.Errno(result)
	}
	return nil
}
