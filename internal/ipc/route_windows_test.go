//go:build windows

package ipc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"slices"
	"testing"
	"time"
	"unsafe"

	"github.com/Microsoft/go-winio"
	"github.com/lyone0x/kern/internal/errs"
	"golang.org/x/sys/windows"
)

func forbidOffline(t *testing.T) Dispatch {
	t.Helper()
	return func(context.Context, []string) (any, error) {
		t.Fatal("unsafe fallback to offline execution")
		return nil, nil
	}
}
func requireCode(t *testing.T, err error, code string) {
	t.Helper()
	var app *errs.AppError
	if !errors.As(err, &app) || app.Code != code {
		t.Fatalf("want %s, got %#v", code, err)
	}
}

func TestUserOnlyACLAndSecondaryLaunch(t *testing.T) {
	ep := privateEndpoint(t)
	l, err := ep.claim(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	opens := make(chan []string, 1)
	s := Serve(l, Handler{Activate: func(p []string) error { opens <- p; return nil }})
	defer s.Close()
	c, err := ep.dial(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	sd, err := windows.GetSecurityInfo(windows.Handle(c.(interface{ Fd() uintptr }).Fd()), windows.SE_KERNEL_OBJECT, windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	owner, _, err := sd.Owner()
	if err != nil || owner.String() != ep.sid {
		t.Fatal("unexpected pipe owner", err)
	}
	acl, _, err := sd.DACL()
	if err != nil || acl == nil || acl.AceCount != 1 {
		t.Fatalf("DACL grants more than one identity: %v %v", acl, err)
	}
	var ace *windows.ACCESS_ALLOWED_ACE
	if err = windows.GetAce(acl, 0, &ace); err != nil {
		t.Fatal(err)
	}
	if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE || (*windows.SID)(unsafe.Pointer(&ace.SidStart)).String() != ep.sid {
		t.Fatal("pipe not restricted to current SID")
	}
	paths := []string{`C:\Notes\A.md`, `C:\Notes\中 文.md`}
	other, err := ep.claim(t.Context(), paths)
	if other != nil {
		other.Close()
		t.Fatal("created a second listener")
	}
	if err != nil {
		t.Fatal(err)
	}
	if got := <-opens; !slices.Equal(got, paths) {
		t.Fatalf("launch arguments changed: %v", got)
	}
	// The client will not forward a request to an endpoint with a different owner.
	wrong := ep
	wrong.sid = "S-1-0-0"
	_, err = wrong.route(t.Context(), []string{"workspace", "info"}, forbidOffline(t))
	requireCode(t, err, "PERMISSION_DENIED")
}
func TestBusyOrRemoteNotFoundIsNotAbsent(t *testing.T) {
	ep := privateEndpoint(t)
	l, err := ep.listen()
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	// Name reserved, but no pipe instances accepting, e.g. during GUI startup.
	_, err = ep.route(t.Context(), []string{"doc", "create"}, forbidOffline(t))
	requireCode(t, err, "IPC_TIMEOUT")
	s := Serve(l, Handler{Dispatch: func(context.Context, []string) (any, error) {
		return nil, errs.New("NOT_FOUND", "文档不存在。", nil)
	}})
	defer s.Close()
	_, err = ep.route(t.Context(), []string{"doc", "read"}, forbidOffline(t))
	requireCode(t, err, "NOT_FOUND")
}
func TestOSAccessDenialIsNotAbsence(t *testing.T) {
	ep := privateEndpoint(t)
	// Reserve a private test name with no client access; no account changes.
	l, err := winio.ListenPipe(ep.name, &winio.PipeConfig{SecurityDescriptor: "O:" + ep.sid + "D:P"})
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	_, err = ep.route(t.Context(), []string{"doc", "create"}, forbidOffline(t))
	requireCode(t, err, "PERMISSION_DENIED")
}

func TestResponseDeadlineDoesNotReplayAnAcceptedCommand(t *testing.T) {
	ep := privateEndpoint(t)
	l, err := ep.listen()
	if err != nil {
		t.Fatal(err)
	}
	accepted := make(chan struct{})
	release := make(chan struct{})
	s := Serve(l, Handler{Dispatch: func(ctx context.Context, _ []string) (any, error) {
		close(accepted)
		select {
		case <-release:
		case <-ctx.Done():
		}
		return true, nil
	}})
	defer s.Close()
	defer close(release)
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	_, err = ep.route(ctx, []string{"doc", "create"}, forbidOffline(t))
	requireCode(t, err, "IPC_TIMEOUT")
	select {
	case <-accepted:
	default:
		t.Fatal("deadline hit before the server actually received the command")
	}
}

func TestBrokenOrAmbiguousReplyIsNeverReplayed(t *testing.T) {
	for _, tc := range []struct{ name, reply, code string }{
		{"malformed", "not-json\n", "IPC_PROTOCOL"}, {"mismatched id", `{"id":"other","ok":true,"data":{}}` + "\n", "IPC_PROTOCOL"},
		{"unterminated frame", `{"ok":true}`, "IPC_PROTOCOL"}, {"disconnected", "", "IPC_UNAVAILABLE"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ep := privateEndpoint(t)
			l, err := ep.listen()
			if err != nil {
				t.Fatal(err)
			}
			defer l.Close()
			done := make(chan error, 1)
			go func() {
				c, err := l.Accept()
				if err == nil {
					defer c.Close()
					var q request
					err = readFrame(c, requestLimit, &q)
					if err == nil && tc.reply != "" {
						_, err = io.WriteString(c, tc.reply)
					}
				}
				done <- err
			}()
			_, err = ep.route(t.Context(), []string{"doc", "create"}, forbidOffline(t))
			requireCode(t, err, tc.code)
			if err = <-done; err != nil {
				t.Fatal(err)
			}
		})
	}
}
func TestShutdownInterruptsPendingCallsAndIdleConnections(t *testing.T) {
	ep := privateEndpoint(t)
	l, err := ep.listen()
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	stopped := make(chan struct{})
	s := Serve(l, Handler{Dispatch: func(ctx context.Context, _ []string) (any, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	}})
	defer s.Close()
	idle, err := ep.dial(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer idle.Close()
	done := make(chan error, 1)
	go func() {
		_, e := ep.call(t.Context(), ConnectTimeout, toolMethod, toolParams{[]string{"search"}})
		done <- e
	}()
	select {
	case <-started:
	case err := <-done:
		t.Fatal(err)
	case <-time.After(2 * time.Second):
		t.Fatal("handler not started")
	}
	s.Close()
	<-stopped
	if err = <-done; err == nil {
		t.Fatal("incomplete request succeeded")
	}
	_ = idle.SetDeadline(time.Now().Add(time.Second))
	if _, err = idle.Read(make([]byte, 1)); err == nil {
		t.Fatal("idle connection stayed open")
	}
}
func TestInvalidEnvelopeDoesNotDispatch(t *testing.T) {
	ep := privateEndpoint(t)
	l, err := ep.listen()
	if err != nil {
		t.Fatal(err)
	}
	s := Serve(l, Handler{Dispatch: func(context.Context, []string) (any, error) { return nil, fmt.Errorf("unexpected dispatch") }})
	defer s.Close()
	for _, q := range []string{`{"id":"x","method":"cli.dispatch","params":{"args":["workspace","info"],"online":false}}`, `{"id":"x","method":"unknown","params":{}}`} {
		func() {
			c, err := ep.dial(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			defer c.Close()
			_ = c.SetDeadline(time.Now().Add(time.Second))
			if _, err = io.WriteString(c, q+"\n"); err != nil {
				t.Fatal(err)
			}
			var r response
			if err = readFrame(c, responseLimit, &r); err != nil {
				t.Fatal(err)
			}
			if r.ID != "x" || r.OK == nil || *r.OK || r.Error == nil || (r.Error.Code != "IPC_PROTOCOL" && r.Error.Code != "IPC_METHOD_NOT_FOUND") {
				t.Fatalf("bad error: %+v", r)
			}
		}()
	}
}

// Leaving an MCP tools/call must release its desktop dispatch, not merely
// stop waiting on the stdio side. This test uses an actual private pipe.
func TestCancelledCallerStopsDesktopDispatch(t *testing.T) {
	ep := privateEndpoint(t)
	l, err := ep.listen()
	if err != nil {
		t.Fatal(err)
	}
	started, stopped := make(chan struct{}), make(chan struct{})
	srv := Serve(l, Handler{Dispatch: func(ctx context.Context, _ []string) (any, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	}})
	defer srv.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	result := make(chan error, 1)
	go func() { _, e := ep.route(ctx, []string{"search"}, forbidOffline(t)); result <- e }()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("not dispatched")
	}
	cancel()
	requireCode(t, <-result, "CANCELLED")
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("desktop dispatch outlived cancelled client")
	}
}
