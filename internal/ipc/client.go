package ipc

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net"
	"time"
)

type endpoint struct{ name, sid string }

// This sentinel is produced ONLY by the local OS when opening a missing pipe.
// Remote errors (even NOT_FOUND), EOF, busy, wrong owner and timeouts are final.
var absent = errors.New("desktop pipe does not exist")

func RouteCLI(ctx context.Context, args []string, offline Dispatch) (any, error) {
	e, err := currentEndpoint()
	if err != nil {
		return nil, transportError(err)
	}
	return e.route(ctx, args, offline)
}
func (e endpoint) route(ctx context.Context, args []string, offline Dispatch) (any, error) {
	data, err := e.call(ctx, ConnectTimeout, toolMethod, toolParams{args})
	if err == absent {
		if err = ctx.Err(); err != nil {
			return nil, transportError(err)
		}
		return offline(ctx, args)
	}
	return data, err
}

// ClaimDesktop elects the primary before either settings or Wails are opened.
// A successful handoff returns (nil,nil). Never start another GUI on IPC failure.
func ClaimDesktop(ctx context.Context, paths []string) (net.Listener, error) {
	e, err := currentEndpoint()
	if err != nil {
		return nil, transportError(err)
	}
	return e.claim(ctx, paths)
}
func (e endpoint) claim(ctx context.Context, paths []string) (net.Listener, error) {
	l, err := e.listen()
	if err == nil {
		return l, nil
	}
	if !possibleExistingPipe(err) {
		return nil, transportError(err)
	}
	// A simultaneous first launch may have reserved the name but not accepted yet.
	ack, callErr := e.call(ctx, CallTimeout, openMethod, openParams{paths})
	if callErr == absent {
		return nil, transportError(err)
	}
	if callErr == nil && string(ack) != "true" {
		return nil, protocolError()
	}
	return nil, callErr
}
func (e endpoint) call(parent context.Context, connectTimeout time.Duration, method string, params any) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(parent, CallTimeout)
	defer cancel()
	dialCtx, stopDial := context.WithTimeout(ctx, connectTimeout)
	conn, err := e.dial(dialCtx)
	stopDial()
	if err == absent {
		return nil, absent
	}
	if err != nil {
		return nil, transportError(err)
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err = conn.SetDeadline(deadline); err != nil {
		return nil, transportError(err)
	}
	if method == openMethod {
		allowDesktopForeground(conn)
	}
	data, err := json.Marshal(params)
	if err != nil {
		return nil, err
	}
	q := request{ID: rand.Text(), Method: method, Params: data}
	var r response
	if err = writeFrame(conn, q, requestLimit); err == nil {
		err = readFrame(conn, responseLimit, &r)
	}
	if err != nil {
		if ctx.Err() != nil {
			err = ctx.Err()
		}
		return nil, transportError(err)
	}
	if r.ID != q.ID || r.OK == nil {
		return nil, protocolError()
	}
	if *r.OK {
		if len(r.Data) == 0 || r.Error != nil {
			return nil, protocolError()
		}
		return r.Data, nil
	}
	if len(r.Data) > 0 || r.Error == nil || r.Error.Code == "" || r.Error.Message == "" {
		return nil, protocolError()
	}
	return nil, r.Error
}
