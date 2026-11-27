package ipc

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"sync"

	"github.com/lyone0x/kern/internal/errs"
)

type Server struct {
	listener net.Listener
	cancel   context.CancelFunc
	done     chan struct{}
	once     sync.Once
}

// Serve takes ownership of l. Closing cancels handlers, interrupts idle reads and
// waits for all dispatches before the host releases the cross-process writer lease.
func Serve(l net.Listener, h Handler) *Server {
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{listener: l, cancel: cancel, done: make(chan struct{})}
	go func() {
		defer close(s.done)
		var wg sync.WaitGroup
		defer wg.Wait()
		defer func() {
			if r := recover(); r != nil {
				slog.Error("desktop pipe listener stopped", "error", r)
			}
			cancel()
		}()
		slots := make(chan struct{}, 16)
		for {
			select {
			case slots <- struct{}{}:
			case <-ctx.Done():
				return
			}
			c, err := l.Accept()
			if err != nil {
				if ctx.Err() == nil {
					slog.Error("desktop pipe accept failed", "error", err)
				}
				return
			}
			wg.Go(func() { defer func() { <-slots }(); serveOne(ctx, c, h) })
		}
	}()
	return s
}
func (s *Server) Close() { s.once.Do(func() { s.cancel(); _ = s.listener.Close(); <-s.done }) }

func serveOne(parent context.Context, c net.Conn, h Handler) {
	defer c.Close()
	ctx, cancel := context.WithTimeout(parent, CallTimeout)
	defer cancel()
	stop := context.AfterFunc(ctx, func() { _ = c.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err := c.SetDeadline(deadline); err != nil {
		return
	}
	var q request
	defer func() {
		if r := recover(); r != nil {
			slog.Error("desktop pipe handler panicked", "error", r)
			sendError(c, q.ID, errs.New("INTERNAL_ERROR", "桌面调用未完成。", nil))
		}
	}()
	if err := readFrame(c, requestLimit, &q); err != nil {
		sendError(c, "", err)
		return
	}
	// The connection is one request / one reply. The caller closes its end
	// on cancellation. Notice that disconnect while dispatch is still running,
	// not at the later attempt to send a response.
	peerDone := make(chan struct{})
	go func() {
		defer close(peerDone)
		var extra [1]byte
		_, _ = c.Read(extra[:])
		cancel()
	}()
	defer func() { _ = c.Close(); <-peerDone }()
	v, err := h.handle(ctx, q)
	if err != nil {
		sendError(c, q.ID, err)
		return
	}
	data, err := json.Marshal(v)
	if err != nil {
		sendError(c, q.ID, err)
		return
	}
	if len(data) >= responseLimit {
		sendError(c, q.ID, tooLarge())
		return
	}
	ok := true
	if err = writeFrame(c, response{ID: q.ID, OK: &ok, Data: data}, responseLimit); err != nil {
		// A size error happens before any bytes are sent. Never append to a partial frame.
		var app *errs.AppError
		if errors.As(err, &app) {
			sendError(c, q.ID, app)
		}
	}
}
func sendError(c net.Conn, id string, err error) {
	var app *errs.AppError
	if !errors.As(err, &app) {
		app = errs.New("INTERNAL_ERROR", "桌面调用未完成。", nil)
	}
	ok := false
	_ = writeFrame(c, response{ID: id, OK: &ok, Error: app}, responseLimit)
}
