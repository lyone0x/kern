//go:build windows

package ipc

import (
	"context"
	"errors"
	"net"
	"os"

	"github.com/Microsoft/go-winio"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
	"golang.org/x/sys/windows"
)

func currentEndpoint() (endpoint, error) {
	hash, sid, err := platform.UserIdentity()
	return endpoint{`\\.\pipe\kern-ipc-` + hash, sid}, err
}
func (e endpoint) listen() (net.Listener, error) {
	// go-winio exclusively creates the first instance and sets REJECT_REMOTE_CLIENTS.
	// Explicit owner (also in elevated sessions) and a protected, single-user DACL.
	return winio.ListenPipe(e.name, &winio.PipeConfig{SecurityDescriptor: "O:" + e.sid + "D:P(A;;GA;;;" + e.sid + ")", InputBufferSize: 65536, OutputBufferSize: 65536})
}
func possibleExistingPipe(err error) bool {
	return errors.Is(err, windows.ERROR_ACCESS_DENIED) || errors.Is(err, windows.ERROR_ALREADY_EXISTS) || errors.Is(err, windows.ERROR_FILE_EXISTS) || errors.Is(err, windows.ERROR_PIPE_BUSY)
}
func (e endpoint) dial(ctx context.Context) (net.Conn, error) {
	c, err := winio.DialPipeAccess(ctx, e.name, windows.GENERIC_READ|windows.GENERIC_WRITE|windows.READ_CONTROL)
	var openErr *os.PathError
	if errors.As(err, &openErr) && openErr.Op == "open" && openErr.Path == e.name && errors.Is(openErr.Err, windows.ERROR_FILE_NOT_FOUND) {
		return nil, absent
	}
	if err != nil {
		return nil, err
	}
	// A name derived from a SID is not authentication. Check the owner on THIS
	// connected handle before forwarding paths, document text or foreground rights.
	h := windows.Handle(c.(interface{ Fd() uintptr }).Fd())
	sd, err := windows.GetSecurityInfo(h, windows.SE_KERNEL_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err == nil {
		var owner *windows.SID
		owner, _, err = sd.Owner()
		if err == nil && owner != nil && owner.String() == e.sid {
			return c, nil
		}
	}
	_ = c.Close()
	return nil, errs.New("PERMISSION_DENIED", "无法验证桌面管道属于当前用户。", nil)
}

var allowForeground = windows.NewLazySystemDLL("user32.dll").NewProc("AllowSetForegroundWindow")

func allowDesktopForeground(c net.Conn) {
	// Explorer can pass its foreground entitlement to the existing window via
	// this short-lived human launch. Normal CLI dispatch never requests focus.
	var pid uint32
	if windows.GetNamedPipeServerProcessId(windows.Handle(c.(interface{ Fd() uintptr }).Fd()), &pid) == nil && pid != 0 {
		_, _, _ = allowForeground.Call(uintptr(pid))
	}
}
