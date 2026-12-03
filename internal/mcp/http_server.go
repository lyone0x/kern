package mcp

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/errs"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

// HTTPServer owns only the network lifetime. Every tool uses the desktop's
// existing dispatcher, including its write lane, draft probes and audit log.
type HTTPServer struct {
	mu       sync.Mutex
	store    *appstate.Store
	dispatch Dispatch
	version  string
	run      *httpRun
	cfg      appstate.MCPHTTPConfig
	failure  string
}
type HTTPState struct {
	Enabled bool     `json:"enabled"`
	Running bool     `json:"running"`
	Port    int      `json:"port"`
	Token   string   `json:"token"`
	URLs    []string `json:"urls"`
	Error   string   `json:"error"`
}
type httpRun struct {
	mu       sync.Mutex
	stopping bool
	calls    sync.WaitGroup
	requests sync.WaitGroup
	cancel   context.CancelFunc
	done     chan struct{}
	server   *http.Server
	sdk      *sdk.Server
	token    string
}

func NewHTTPServer(store *appstate.Store, dispatch Dispatch, version string) *HTTPServer {
	c, e := store.LoadConfig()
	s := &HTTPServer{store: store, dispatch: dispatch, version: version, cfg: c.MCPHTTP}
	if e != nil {
		s.failure = e.Error()
	}
	return s
}
func (s *HTTPServer) State() HTTPState { s.mu.Lock(); defer s.mu.Unlock(); return s.state() }
func (s *HTTPServer) state() HTTPState {
	urls := []string{}
	running := false
	if s.run != nil {
		s.run.mu.Lock()
		running = !s.run.stopping
		s.run.mu.Unlock()
	}
	if running {
		for _, host := range localIPs() {
			urls = append(urls, "http://"+net.JoinHostPort(host, strconv.Itoa(s.cfg.Port))+"/mcp")
		}
	}
	return HTTPState{s.cfg.Enabled, running, s.cfg.Port, s.cfg.Token, urls, s.failure}
}
func localIPs() []string {
	out := []string{"127.0.0.1"}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		p, e := netip.ParsePrefix(a.String())
		if e != nil {
			continue
		}
		ip := p.Addr().Unmap()
		if ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() || ip.IsLoopback() {
			continue
		}
		out = append(out, ip.String())
	}
	slices.Sort(out[1:])
	return slices.Compact(out)
}
func newToken() (string, error) {
	b := make([]byte, 32)
	if _, e := rand.Read(b); e != nil {
		return "", e
	}
	return hex.EncodeToString(b), nil
}
func (s *HTTPServer) Start(ctx context.Context) error {
	s.mu.Lock()
	enabled, port := s.cfg.Enabled, s.cfg.Port
	s.mu.Unlock()
	if !enabled {
		return nil
	}
	_, e := s.Configure(ctx, true, port)
	return e
}
func (s *HTTPServer) Configure(ctx context.Context, enabled bool, port int) (HTTPState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if port < 1 || port > 65535 {
		return s.state(), errs.New("INVALID_ARGUMENT", "端口须为 1–65535。", nil)
	}
	// Persist an explicit disable even if an in-flight commit takes longer
	// than the network grace period. Restart must not re-enable the service.
	if !enabled {
		cfg := s.cfg
		cfg.Enabled, cfg.Port = false, port
		if _, e := s.store.ChangeConfig(ctx, func(c *appstate.Config) error { c.MCPHTTP = cfg; return nil }); e != nil {
			return s.state(), e
		}
		s.cfg = cfg
		if e := s.stop(); e != nil {
			return s.state(), e
		}
		s.failure = ""
		return s.state(), nil
	}
	if s.run != nil && enabled && s.cfg.Port == port && s.state().Running {
		return s.state(), nil
	}
	if s.run != nil {
		if e := s.stop(); e != nil {
			return s.state(), e
		}
	}
	cfg := s.cfg
	cfg.Enabled = enabled
	cfg.Port = port
	if enabled && cfg.Token == "" {
		var e error
		cfg.Token, e = newToken()
		if e != nil {
			return s.state(), e
		}
	}
	var listeners []net.Listener
	if enabled {
		// Explicit dual-stack listeners avoid platform-dependent wildcard behaviour.
		l, e := net.Listen("tcp4", net.JoinHostPort("0.0.0.0", strconv.Itoa(port)))
		if e != nil {
			s.failure = "端口不可用，请修改端口后重试。"
			return s.state(), errs.New("MCP_LISTEN_FAILED", s.failure, nil)
		}
		listeners = append(listeners, l)
		l6, e6 := net.Listen("tcp6", net.JoinHostPort("::", strconv.Itoa(port)))
		if e6 == nil {
			listeners = append(listeners, l6)
		} else {
			addrs, _ := net.InterfaceAddrs()
			for _, a := range addrs {
				prefix, e := netip.ParsePrefix(a.String())
				if e == nil && prefix.Addr().Is6() {
					l.Close()
					s.failure = "IPv6 端口不可用，请修改端口后重试。"
					return s.state(), errs.New("MCP_LISTEN_FAILED", s.failure, nil)
				}
			}
		}
	}
	if _, e := s.store.ChangeConfig(ctx, func(c *appstate.Config) error { c.MCPHTTP = cfg; return nil }); e != nil {
		for _, l := range listeners {
			l.Close()
		}
		return s.state(), e
	}
	s.cfg = cfg
	s.failure = ""
	if enabled {
		s.run = s.startRun(listeners)
	}
	return s.state(), nil
}
func (s *HTTPServer) ResetToken(ctx context.Context) (HTTPState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	token, e := newToken()
	if e != nil {
		return s.state(), e
	}
	if _, e = s.store.ChangeConfig(ctx, func(c *appstate.Config) error { c.MCPHTTP.Token = token; return nil }); e != nil {
		return s.state(), e
	}
	s.cfg.Token = token
	if s.run != nil {
		s.run.mu.Lock()
		s.run.token = token
		s.run.mu.Unlock()
	}
	return s.state(), nil
}
func (s *HTTPServer) startRun(listeners []net.Listener) *httpRun {
	ctx, cancel := context.WithCancel(context.Background())
	r := &httpRun{cancel: cancel, done: make(chan struct{}), token: s.cfg.Token}
	runContext := ctx
	r.sdk = New(func(ctx context.Context, args []string) (any, error) {
		r.mu.Lock()
		if r.stopping {
			r.mu.Unlock()
			return nil, errs.New("MCP_STOPPING", "MCP 正在停止。", nil)
		}
		r.calls.Add(1)
		r.mu.Unlock()
		defer r.calls.Done()
		callContext, cancelCall := context.WithCancel(ctx)
		stopCancel := context.AfterFunc(runContext, cancelCall)
		defer func() { stopCancel(); cancelCall() }()
		return s.dispatch(callContext, args)
	}, s.version)
	// Our per-request Host whitelist also permits current host-interface IPs
	// on local connections; replace the SDK's narrower loopback-only check.
	handler := sdk.NewStreamableHTTPHandler(func(*http.Request) *sdk.Server { return r.sdk }, &sdk.StreamableHTTPOptions{JSONResponse: true, SessionTimeout: 10 * time.Minute, DisableLocalhostProtection: true})
	port := s.cfg.Port
	r.server = &http.Server{ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10, BaseContext: func(net.Listener) context.Context { return ctx }, Handler: http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		r.mu.Lock()
		if r.stopping {
			r.mu.Unlock()
			http.Error(w, "service stopping", 503)
			return
		}
		r.requests.Add(1)
		r.mu.Unlock()
		defer r.requests.Done()
		w.Header().Set("Cache-Control", "no-store")
		if !validHost(q.Host, port) || !validOrigin(q.Header.Values("Origin"), port) {
			http.Error(w, "forbidden", 403)
			return
		}
		if q.URL.Path == "/health" && q.Method == http.MethodGet {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprintln(w, `{"status":"ok","app":"kern"}`)
			return
		}
		if q.URL.Path != "/mcp" {
			http.NotFound(w, q)
			return
		}
		r.mu.Lock()
		token := r.token
		r.mu.Unlock()
		headers := q.Header.Values("Authorization")
		provided := ""
		if len(headers) == 1 {
			scheme, value, ok := strings.Cut(headers[0], " ")
			if ok && strings.EqualFold(scheme, "Bearer") {
				provided = value
			}
		}
		a, b := sha256.Sum256([]byte(provided)), sha256.Sum256([]byte(token))
		if provided == "" || subtle.ConstantTimeCompare(a[:], b[:]) != 1 {
			w.Header().Set("WWW-Authenticate", `Bearer realm="kern"`)
			http.Error(w, "unauthorized", 401)
			return
		}
		if q.Method != http.MethodPost && q.Method != http.MethodDelete {
			w.Header().Set("Allow", "POST, DELETE")
			http.Error(w, "method not allowed", 405)
			return
		}
		q.Body = http.MaxBytesReader(w, q.Body, 8<<20)
		handler.ServeHTTP(w, q)
	})}
	for _, l := range listeners {
		go func(l net.Listener) { _ = r.server.Serve(l) }(l)
	}
	return r
}
func validHost(authority string, port int) bool {
	host, p, e := net.SplitHostPort(authority)
	if e != nil {
		if strings.ContainsAny(authority, "[]:") {
			if !strings.HasPrefix(authority, "[") || !strings.HasSuffix(authority, "]") {
				return false
			}
			host = authority[1 : len(authority)-1]
			parsed, err := netip.ParseAddr(host)
			if err != nil || !parsed.Is6() {
				return false
			}
		} else {
			host = authority
		}
		p = "80"
	}
	if p != strconv.Itoa(port) {
		return false
	}
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip, e := netip.ParseAddr(host)
	if e != nil {
		return false
	}
	ip = ip.Unmap()
	if ip == netip.MustParseAddr("127.0.0.1") || ip == netip.IPv6Loopback() {
		return true
	}
	addrs, e := net.InterfaceAddrs()
	if e != nil {
		return false
	}
	for _, a := range addrs {
		prefix, e := netip.ParsePrefix(a.String())
		if e == nil && prefix.Addr().Unmap() == ip {
			return true
		}
	}
	return false
}
func validOrigin(values []string, port int) bool {
	if len(values) == 0 {
		return true
	}
	if len(values) != 1 {
		return false
	}
	raw := values[0]
	if raw == "" {
		return true
	}
	u, e := url.Parse(raw)
	return e == nil && u.Scheme == "http" && u.User == nil && u.Path == "" && u.RawQuery == "" && u.Fragment == "" && validHost(u.Host, port)
}
func (s *HTTPServer) stop() error {
	r := s.run
	if r == nil {
		return nil
	}
	r.mu.Lock()
	first := !r.stopping
	r.stopping = true
	r.mu.Unlock()
	if first {
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			_ = r.server.Shutdown(ctx)
			r.cancel()
			_ = r.server.Close()
			r.requests.Wait()
			for session := range r.sdk.Sessions() {
				_ = session.Close()
			}
			r.calls.Wait()
			close(r.done)
		}()
	}
	select {
	case <-r.done:
		s.run = nil
		return nil
	case <-time.After(3 * time.Second):
		s.failure = "正在等待文件写入安全结束，请稍后重试。"
		return errs.New("MCP_STOPPING", s.failure, nil)
	}
}

// Close is called before releasing the desktop writer lease. Network waits are
// bounded, but a dispatch already committing must finish before process exit.
func (s *HTTPServer) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.stop(); e != nil {
		<-s.run.done
		s.run = nil
	}
}
