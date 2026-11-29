package update

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

type Options struct {
	Current, Kind, Arch string
	Client              *http.Client
}
type State struct {
	Revision  uint64     `json:"revision"`
	Status    string     `json:"status"`
	Current   string     `json:"current"`
	Kind      string     `json:"kind"`
	Automatic bool       `json:"automatic"`
	Candidate *Candidate `json:"candidate"`
	Received  int64      `json:"received"`
	Code      string     `json:"code"`
	Message   string     `json:"message"`
	RetryAt   time.Time  `json:"retryAt"`
	CheckedAt time.Time  `json:"checkedAt"`
}
type preferences struct {
	LastCheck time.Time `json:"lastCheck"`
	RetryAt   time.Time `json:"retryAt"`
}
type Manager struct {
	mu          sync.Mutex
	store       *appstate.Store
	options     Options
	client      *http.Client
	state       State
	preferences preferences
	loadError   error
	cancel      context.CancelFunc
	ctx         context.Context
	stop        context.CancelFunc
	file        string
	Changed     func(State)
}

func New(store *appstate.Store, options Options) *Manager {
	ctx, stop := context.WithCancel(context.Background())
	client := &http.Client{Timeout: 10 * time.Minute}
	if options.Client != nil {
		*client = *options.Client
	}
	client.CheckRedirect = func(r *http.Request, via []*http.Request) error {
		if len(via) >= 5 || len(via) == 0 || via[0].URL.String() == releaseAPI || !safeURL(r.URL.String(), false) {
			return errs.New("UPDATE_SOURCE", "更新下载重定向来源不受信任。", nil)
		}
		r.Header.Del("Authorization")
		r.Header.Del("Cookie")
		return nil
	}
	m := &Manager{store: store, options: options, client: client, ctx: ctx, stop: stop, preferences: preferences{}}
	raw, e := os.ReadFile(filepath.Join(store.Dir(), "updates.json"))
	if e == nil {
		if len(raw) > 4096 || json.Unmarshal(raw, &m.preferences) != nil {
			m.loadError = errs.New("UPDATE_SETTINGS", "更新设置损坏，原文件已保留。", nil)
		}
	} else if !os.IsNotExist(e) {
		m.loadError = e
	}
	config, configErr := store.LoadConfig()
	if configErr != nil {
		m.loadError = configErr
	}
	m.state = State{Status: "idle", Current: options.Current, Kind: options.Kind, Automatic: config.CheckUpdates, CheckedAt: m.preferences.LastCheck, RetryAt: m.preferences.RetryAt}
	if status, message := installOutcome(store.Dir()); status != "" {
		m.state.Status = status
		m.state.Message = message
		if status == "error" {
			m.state.Code = "UPDATE_INSTALL"
		}
	}
	if time.Now().Before(m.preferences.RetryAt) {
		m.state.Status = "error"
		m.state.Code = "UPDATE_RATE_LIMIT"
		m.state.Message = "更新检查受到限流，请稍后重试。"
	}
	if m.loadError != nil {
		m.state.Status = "error"
		m.state.Code = "UPDATE_SETTINGS"
		m.state.Message = "更新设置不可读，请修复后重启。"
	}
	return m
}
func (m *Manager) State() State { m.mu.Lock(); defer m.mu.Unlock(); return m.state }
func (m *Manager) emit(state State) {
	if m.Changed != nil {
		m.Changed(state)
	}
}
func (m *Manager) Close() { m.stop(); m.Cancel() }
func (m *Manager) Cancel() {
	m.mu.Lock()
	cancel := m.cancel
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}
func (m *Manager) savePreferences(p preferences) error {
	raw, e := json.Marshal(p)
	if e != nil {
		return e
	}
	if e = platform.AtomicWrite(m.ctx, filepath.Join(m.store.Dir(), "updates.json"), raw, 0600); e == nil {
		m.preferences = p
	}
	return e
}
func (m *Manager) SetAutomatic(value bool) error {
	m.mu.Lock()
	if m.loadError != nil {
		m.mu.Unlock()
		return m.loadError
	}
	_, e := m.store.ChangeConfig(m.ctx, func(c *appstate.Config) error { c.CheckUpdates = value; return nil })
	if e == nil {
		m.state.Automatic = value
		m.state.Revision++
	}
	state := m.state
	m.mu.Unlock()
	m.emit(state)
	return e
}

// Start runs after the window is ready. It owns no separate process or service.
func (m *Manager) Start() {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				slog.Error("update check stopped", "error", r)
				m.complete("error", errs.New("UPDATE_FAILED", "后台更新检查已停止，可手动重试。", nil))
			}
		}()
		timer := time.NewTimer(3 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-m.ctx.Done():
				return
			case <-timer.C:
				m.Check(m.ctx, false)
				timer.Reset(time.Hour)
			}
		}
	}()
}
func (m *Manager) begin(ctx context.Context, status string) (context.Context, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cancel != nil || m.loadError != nil || m.ctx.Err() != nil || status == "downloading" && (m.state.Candidate == nil || m.state.Status == "ready") {
		return ctx, false
	}
	child, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(m.ctx, cancel)
	m.cancel = func() { stop(); cancel() }
	m.state.Status = status
	m.state.Revision++
	m.state.Code = ""
	m.state.Message = ""
	m.state.Received = 0
	if status == "checking" {
		m.state.Candidate = nil
		m.file = ""
	}
	return child, true
}
func (m *Manager) complete(status string, e error) State {
	m.mu.Lock()
	cancel := m.cancel
	m.cancel = nil
	m.state.Status = status
	m.state.Revision++
	if e != nil {
		var app *errs.AppError
		if errors.Is(e, context.Canceled) {
			m.state.Status = "cancelled"
			m.state.Code = "CANCELLED"
			m.state.Message = "更新操作已取消。"
		} else if errors.As(e, &app) {
			m.state.Code = app.Code
			m.state.Message = app.Message
		} else {
			var network net.Error
			if errors.As(e, &network) {
				m.state.Code = "UPDATE_OFFLINE"
				m.state.Message = "暂时无法连接更新服务，请稍后重试。"
			} else {
				m.state.Code = "UPDATE_FAILED"
				m.state.Message = "更新操作未完成，请重试。"
			}
		}
	}
	state := m.state
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	m.emit(state)
	return state
}
func (m *Manager) Check(ctx context.Context, manual bool) State {
	m.mu.Lock()
	now := time.Now()
	p := m.preferences
	skip := (!manual && (!m.state.Automatic || now.Sub(p.LastCheck) < 24*time.Hour)) || now.Before(p.RetryAt) || !manual && m.state.Status == "ready"
	m.mu.Unlock()
	if skip {
		return m.State()
	}
	ctx, ok := m.begin(ctx, "checking")
	if !ok {
		return m.State()
	}
	m.emit(m.State())
	m.mu.Lock()
	p = m.preferences
	p.LastCheck = now
	e := m.savePreferences(p)
	m.state.CheckedAt = now
	m.mu.Unlock()
	if e != nil {
		return m.complete("error", e)
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	request, e := http.NewRequestWithContext(ctx, "GET", releaseAPI, nil)
	if e != nil {
		return m.complete("error", e)
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	request.Header.Set("User-Agent", "Kern/"+m.options.Current)
	response, e := m.client.Do(request)
	if e != nil {
		return m.complete("error", e)
	}
	defer response.Body.Close()
	if response.StatusCode == 429 || response.StatusCode == 403 && response.Header.Get("X-RateLimit-Remaining") == "0" {
		retry := time.Now().Add(time.Hour)
		if seconds, e := strconv.Atoi(response.Header.Get("Retry-After")); e == nil && seconds > 0 {
			retry = time.Now().Add(time.Duration(min(seconds, 86400)) * time.Second)
		} else if reset, e := strconv.ParseInt(response.Header.Get("X-RateLimit-Reset"), 10, 64); e == nil {
			value := time.Unix(reset, 0)
			if value.After(time.Now()) && value.Before(time.Now().Add(24*time.Hour)) {
				retry = value
			}
		}
		m.mu.Lock()
		p = m.preferences
		p.RetryAt = retry
		persistErr := m.savePreferences(p)
		m.state.RetryAt = retry
		m.mu.Unlock()
		if persistErr != nil {
			return m.complete("error", persistErr)
		}
		return m.complete("error", errs.New("UPDATE_RATE_LIMIT", "更新检查受到限流，请稍后重试。", nil))
	}
	if response.StatusCode != http.StatusOK {
		return m.complete("error", errs.New("UPDATE_RESPONSE", "更新服务未返回有效发行信息，请稍后重试。", response.StatusCode))
	}
	raw, e := readResponse(response.Body, 2<<20)
	if e != nil {
		return m.complete("error", e)
	}
	var release Release
	if e = json.Unmarshal(raw, &release); e != nil {
		return m.complete("error", errs.New("UPDATE_RESPONSE", "更新信息格式无效。", nil))
	}
	candidate, e := SelectRelease(release, m.options.Current, m.options.Kind, m.options.Arch)
	if e != nil {
		return m.complete("error", e)
	}
	m.mu.Lock()
	m.state.Candidate = candidate
	p = m.preferences
	p.RetryAt = time.Time{}
	e = m.savePreferences(p)
	m.state.RetryAt = time.Time{}
	m.mu.Unlock()
	if e != nil {
		return m.complete("error", e)
	}
	if candidate == nil {
		return m.complete("current", nil)
	}
	return m.complete("available", nil)
}
