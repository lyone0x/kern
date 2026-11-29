//go:build windows

package watcher

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"runtime/debug"
	"unicode/utf16"

	"golang.org/x/sys/windows"
)

// fsnotify's Windows backend requests LAST_WRITE and NAME changes but not
// attributes. One cancellable recursive handle per mounted root fills that gap.
func watchAttributes(ctx context.Context, root string, emit func(string), report func(error)) (*attributeWatch, error) {
	name, err := windows.UTF16PtrFromString(root)
	if err != nil {
		return nil, err
	}
	handle, err := windows.CreateFile(name, windows.FILE_LIST_DIRECTORY, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OVERLAPPED, 0)
	if err != nil {
		return nil, err
	}
	event, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		windows.CloseHandle(handle)
		return nil, err
	}
	child, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	armed := make(chan error, 1)
	go func() {
		defer close(done)
		defer windows.CloseHandle(event)
		defer windows.CloseHandle(handle)
		first := true
		defer func() {
			if failure := recover(); failure != nil {
				err := fmt.Errorf("attribute watcher stopped: %v", failure)
				slog.Error("attribute watcher stopped", "error", err, "stack", string(debug.Stack()))
				if first {
					armed <- err
				} else {
					report(err)
				}
			}
		}()
		buffer := make([]byte, 64*1024)
		for {
			if child.Err() != nil {
				if first {
					armed <- child.Err()
				}
				return
			}
			windows.ResetEvent(event)
			overlapped := windows.Overlapped{HEvent: event}
			err := windows.ReadDirectoryChanges(handle, &buffer[0], uint32(len(buffer)), true, windows.FILE_NOTIFY_CHANGE_ATTRIBUTES, nil, &overlapped, 0)
			if err != nil && !errors.Is(err, windows.ERROR_IO_PENDING) {
				if first {
					armed <- err
				} else {
					report(err)
				}
				return
			}
			if first {
				armed <- nil
				first = false
			}
			for {
				if child.Err() != nil {
					windows.CancelIoEx(handle, &overlapped)
					// Keep the OVERLAPPED and buffer alive until cancellation has completed.
					var ignored uint32
					_ = windows.GetOverlappedResult(handle, &overlapped, &ignored, true)
					return
				}
				state, waitErr := windows.WaitForSingleObject(event, 100)
				if waitErr != nil {
					windows.CancelIoEx(handle, &overlapped)
					var ignored uint32
					_ = windows.GetOverlappedResult(handle, &overlapped, &ignored, true)
					report(waitErr)
					return
				}
				if state == windows.WAIT_OBJECT_0 {
					break
				}
			}
			var size uint32
			if err = windows.GetOverlappedResult(handle, &overlapped, &size, false); err != nil {
				if child.Err() == nil {
					report(err)
				}
				return
			}
			if size == 0 {
				emit(root)
				continue
			} // overflow: invalidate the root rather than lose changes
			for at := uint32(0); at+12 <= size; {
				next := binary.LittleEndian.Uint32(buffer[at:])
				length := binary.LittleEndian.Uint32(buffer[at+8:])
				if length%2 != 0 || length > size-at-12 {
					report(fmt.Errorf("invalid attribute notification"))
					break
				}
				units := make([]uint16, length/2)
				for n := range units {
					units[n] = binary.LittleEndian.Uint16(buffer[at+12+uint32(n)*2:])
				}
				emit(filepath.Join(root, string(utf16.Decode(units))))
				if next == 0 {
					break
				}
				if next < 12 || next > size-at {
					break
				}
				at += next
			}
		}
	}()
	if err = <-armed; err != nil {
		cancel()
		<-done
		return nil, err
	}
	return &attributeWatch{close: func() { cancel(); <-done }, done: done}, nil
}
