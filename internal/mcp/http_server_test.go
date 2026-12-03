package mcp

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/lyone0x/kern/internal/appstate"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

func freePort(t *testing.T) int {
	t.Helper()
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	p := l.Addr().(*net.TCPAddr).Port
	l.Close()
	return p
}
func setupHTTP(t *testing.T, dispatch Dispatch) *HTTPServer {
	t.Helper()
	store, e := appstate.New(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s := NewHTTPServer(store, dispatch, "test")
	t.Cleanup(s.Close)
	if _, e = s.Configure(context.Background(), true, freePort(t)); e != nil {
		t.Fatal(e)
	}
	return s
}
func httpRequest(t *testing.T, s *HTTPServer, method, path, token, origin, host, body string) (int, http.Header, string) {
	t.Helper()
	st := s.State()
	r, e := http.NewRequest(method, fmt.Sprintf("http://127.0.0.1:%d%s", st.Port, path), strings.NewReader(body))
	if e != nil {
		t.Fatal(e)
	}
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	if host != "" {
		r.Host = host
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Accept", "application/json, text/event-stream")
	c := &http.Client{Timeout: 5 * time.Second}
	resp, e := c.Do(r)
	if e != nil {
		t.Fatal(e)
	}
	defer resp.Body.Close()
	b, e := io.ReadAll(resp.Body)
	if e != nil {
		t.Fatal(e)
	}
	return resp.StatusCode, resp.Header, string(b)
}
func TestHTTPAuthenticationAndOriginHostBoundary(t *testing.T) {
	s := setupHTTP(t, func(context.Context, []string) (any, error) { return map[string]any{"mode": "online"}, nil })
	token := s.State().Token
	for _, tc := range []struct {
		name, path, token, origin, host string
		want                            int
	}{
		{"health", "/health", "", "", "", 200},
		{"missing", "/mcp", "", "", "", 401}, {"bad", "/mcp", "wrong", "", "", 401},
		{"origin", "/mcp", token, "https://evil.example", "", 403}, {"null", "/mcp", token, "null", "", 403},
		{"host", "/mcp", token, "", "evil.example", 403}, {"health-host", "/health", "", "", "evil.example", 403},
		{"health-origin", "/health", "", "https://evil.example", "", 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			method := "POST"
			if tc.path == "/health" {
				method = "GET"
			}
			code, h, b := httpRequest(t, s, method, tc.path, tc.token, tc.origin, tc.host, "{}")
			if code != tc.want {
				t.Fatalf("status %d want %d: %s", code, tc.want, b)
			}
			if h.Get("Access-Control-Allow-Origin") != "" {
				t.Fatal("CORS exposed")
			}
			if tc.name == "health" && b != "{\"status\":\"ok\",\"app\":\"kern\"}\n" {
				t.Fatal(b)
			}
		})
	}
	body := `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}`
	code, h, b := httpRequest(t, s, "POST", "/mcp", token, fmt.Sprintf("http://localhost:%d", s.State().Port), "", body)
	if code != 200 || h.Get("Mcp-Session-Id") == "" || !json.Valid([]byte(b)) {
		t.Fatalf("initialize %d %s", code, b)
	}
	if _, e := s.ResetToken(context.Background()); e != nil {
		t.Fatal(e)
	}
	code, _, _ = httpRequest(t, s, "POST", "/mcp", token, "", "", body)
	if code != 401 {
		t.Fatal("old token survived")
	}
	code, _, b = httpRequest(t, s, "POST", "/mcp", s.State().Token, "", "", body)
	if code != 200 {
		t.Fatalf("new token: %d %s", code, b)
	}
}
func TestHTTPPortConflictAndStableRestart(t *testing.T) {
	store, _ := appstate.New(t.TempDir())
	s := NewHTTPServer(store, func(context.Context, []string) (any, error) { return nil, nil }, "test")
	defer s.Close()
	l, e := net.Listen("tcp4", "0.0.0.0:0")
	if e != nil {
		t.Fatal(e)
	}
	port := l.Addr().(*net.TCPAddr).Port
	if _, e = s.Configure(context.Background(), true, port); e == nil {
		t.Fatal("occupied port accepted")
	}
	if s.State().Running {
		t.Fatal("silently chose port")
	}
	l.Close()
	st, e := s.Configure(context.Background(), true, port)
	if e != nil {
		t.Fatal(e)
	}
	token := st.Token
	if _, e = s.Configure(context.Background(), false, port); e != nil {
		t.Fatal(e)
	}
	st, e = s.Configure(context.Background(), true, port)
	if e != nil || st.Token != token || st.Port != port {
		t.Fatalf("restart %+v %v", st, e)
	}
	saved, _ := store.LoadConfig()
	if saved.MCPHTTP.Token != token || !saved.MCPHTTP.Enabled {
		t.Fatal("config not persisted")
	}
}

func TestHTTPShutdownWaitsForDispatchWithoutKeepingListener(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	s := setupHTTP(t, func(ctx context.Context, args []string) (any, error) { close(entered); <-release; return true, nil })
	// Exercise the tracked dispatcher directly through an SDK client over HTTP.
	client := sdk.NewClient(&sdk.Implementation{Name: "shutdown-test", Version: "1"}, nil)
	state := s.State()
	transport := &sdk.StreamableClientTransport{Endpoint: fmt.Sprintf("http://127.0.0.1:%d/mcp", state.Port), HTTPClient: &http.Client{Transport: authTransport{state.Token}}}
	session, e := client.Connect(t.Context(), transport, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer session.Close()
	result := make(chan struct{})
	go func() {
		defer close(result)
		session.CallTool(t.Context(), &sdk.CallToolParams{Name: "workspace_info"})
	}()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("not dispatched")
	}
	stopped := make(chan struct{})
	go func() { s.Close(); close(stopped) }()
	select {
	case <-stopped:
		t.Fatal("released active dispatch")
	case <-time.After(50 * time.Millisecond):
	}
	close(release)
	select {
	case <-stopped:
	case <-time.After(4 * time.Second):
		t.Fatal("shutdown hung")
	}
	<-result
	if s.State().Running {
		t.Fatal("still running")
	}
}

type authTransport struct{ token string }

func (t authTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+t.token)
	return http.DefaultTransport.RoundTrip(r)
}
