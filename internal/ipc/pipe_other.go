//go:build !windows

package ipc

import (
	"context"
	"net"

	"github.com/lyone0x/kern/internal/errs"
)

var unsupported = errs.New("UNSUPPORTED_PLATFORM", "桌面管道需要 Windows。", nil)

func currentEndpoint() (endpoint, error)                { return endpoint{}, unsupported }
func (endpoint) listen() (net.Listener, error)          { return nil, unsupported }
func (endpoint) dial(context.Context) (net.Conn, error) { return nil, unsupported }
func possibleExistingPipe(error) bool                   { return false }
func allowDesktopForeground(net.Conn)                   {}
