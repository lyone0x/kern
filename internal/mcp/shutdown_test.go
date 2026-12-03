package mcp

import (
	"context"
	"fmt"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"net"
	"net/http"
	"sync"
	"testing"
	"time"
)

func TestDisableDeadlineCancelsRequestButRetainsCommit(t *testing.T) {
	entered, cancelled, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var once sync.Once
	defer once.Do(func() { close(release) })
	s := setupHTTP(t, func(ctx context.Context, _ []string) (any, error) {
		close(entered)
		<-ctx.Done()
		close(cancelled)
		// Model a commit already past the cancellable boundary.
		<-release
		return true, nil
	})
	state := s.State()
	client := sdk.NewClient(&sdk.Implementation{Name: "deadline", Version: "1"}, nil)
	session, e := client.Connect(t.Context(), &sdk.StreamableClientTransport{Endpoint: fmt.Sprintf("http://127.0.0.1:%d/mcp", state.Port), HTTPClient: &http.Client{Transport: authTransport{state.Token}}}, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer func() { once.Do(func() { close(release) }); session.Close() }()
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		session.CallTool(t.Context(), &sdk.CallToolParams{Name: "workspace_info"})
	}()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("call did not start")
	}
	start := time.Now()
	disabled, e := s.Configure(t.Context(), false, state.Port)
	if e == nil || disabled.Enabled || disabled.Running {
		t.Fatal("disable must report pending commit and persist off")
	}
	if time.Since(start) > 4*time.Second {
		t.Fatal("network grace period exceeded")
	}
	saved, e := s.store.LoadConfig()
	if e != nil || saved.MCPHTTP.Enabled {
		t.Fatal("disable was not persisted")
	}
	select {
	case <-cancelled:
	case <-time.After(time.Second):
		t.Fatal("request not cancelled at deadline")
	}
	l, e := net.Listen("tcp4", fmt.Sprintf("0.0.0.0:%d", state.Port))
	if e != nil {
		t.Fatal("listener not released", e)
	}
	l.Close()
	s.mu.Lock()
	run := s.run
	s.mu.Unlock()
	select {
	case <-run.done:
		t.Fatal("commit abandoned")
	default:
	}
	once.Do(func() { close(release) })
	select {
	case <-run.done:
	case <-time.After(3 * time.Second):
		t.Fatal("commit did not drain")
	}
	<-finished
	st, e := s.Configure(t.Context(), true, state.Port)
	if e != nil || !st.Running || st.Token != state.Token {
		t.Fatal("could not resume original configuration", e)
	}
}

func TestHostAndOriginParsing(t *testing.T) {
	for _, value := range []string{"localhost:27182", "127.0.0.1:27182", "[::1]:27182"} {
		if !validHost(value, 27182) {
			t.Fatalf("valid Host rejected: %s", value)
		}
	}
	for _, value := range []string{"localhost:", "localhost:bad", "[127.0.0.1]", "[[::1]]", "::1", "evil.invalid:80"} {
		if validHost(value, 80) {
			t.Fatalf("malformed Host accepted: %s", value)
		}
	}
	for _, value := range []string{"http://localhost:27182/", "null", "https://localhost:27182", "http://localhost:27182@evil.invalid"} {
		if validOrigin([]string{value}, 27182) {
			t.Fatalf("invalid Origin accepted: %s", value)
		}
	}
	if !validOrigin(nil, 27182) || !validOrigin([]string{""}, 27182) || validOrigin([]string{"", ""}, 27182) {
		t.Fatal("Origin cardinality")
	}
}
