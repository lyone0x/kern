//go:build windows

package platform

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"github.com/lyone0x/kern/internal/errs"
	"golang.org/x/sys/windows"
	"unsafe"
)

// UserIdentity is shared by the offline writer lease and desktop endpoint.
func UserIdentity() (hash, sid string, err error) {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return "", "", err
	}
	sid = u.User.Sid.String()
	digest := sha256.Sum256([]byte(sid))
	return fmt.Sprintf("%x", digest[:12]), sid, nil
}

// AcquireWriterLease excludes other Kern writers, including portable instances
// that mount the same notes. A process crash releases the last kernel handle.
func AcquireWriterLease(_ string) (func(), error) {
	hash, sid, err := UserIdentity()
	if err != nil {
		return nil, err
	}
	sd, err := windows.SecurityDescriptorFromString("D:P(A;;GA;;;" + sid + ")")
	if err != nil {
		return nil, err
	}
	sa := windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), SecurityDescriptor: sd}
	name, err := windows.UTF16PtrFromString(`Global\Kern.Writer.` + hash)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateMutex(&sa, false, name)
	if err != nil {
		if h != 0 {
			_ = windows.CloseHandle(h)
		}
		if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
			return nil, errs.New("WORKSPACE_BUSY", "桌面或另一个写操作正在使用工作区；未写入磁盘。", nil)
		}
		return nil, err
	}
	return func() { _ = windows.CloseHandle(h) }, nil
}
