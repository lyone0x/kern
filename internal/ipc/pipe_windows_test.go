//go:build windows

package ipc

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"testing"
)

// Exercise the real Named Pipe and ACL, but never claim the user's desktop name.
func privateEndpoint(t *testing.T) endpoint {
	t.Helper()
	ep, err := currentEndpoint()
	if err != nil {
		t.Fatal(err)
	}
	ep.name += "-test-" + rand.Text()
	return ep
}

func TestRoutesToDesktopUntilItsPipeIsGone(t *testing.T) {
	ep := privateEndpoint(t)
	l, err := ep.claim(t.Context(), nil)
	if err != nil || l == nil {
		t.Fatalf("claim: %v", err)
	}
	s := Serve(l, Handler{Dispatch: func(_ context.Context, args []string) (any, error) { return args, nil }})
	t.Cleanup(s.Close)
	offline := func(context.Context, []string) (any, error) { return "offline", nil }
	v, err := ep.route(t.Context(), []string{"workspace", "info"}, offline)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(v)
	if string(b) != `["workspace","info"]` {
		t.Fatalf("not routed online: %s", b)
	}
	s.Close()
	v, err = ep.route(t.Context(), []string{"workspace", "info"}, offline)
	if err != nil || v != "offline" {
		t.Fatalf("released pipe: %v %v", v, err)
	}
}
