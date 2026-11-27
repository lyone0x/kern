//go:build !windows

package platform

import "github.com/lyone0x/kern/internal/errs"

// Kern ships native write tools for Windows only; never silently drop their lock.
func AcquireWriterLease(_ string) (func(), error) {
	return nil, errs.New("UNSUPPORTED_PLATFORM", "离线写入需要 Windows。", nil)
}
