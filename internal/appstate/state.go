// Package appstate persists application preferences separately from session state.
package appstate

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"

	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/platform"
)

type MCPHTTPConfig struct {
	Enabled bool   `json:"enabled"`
	Port    int    `json:"port"`
	Token   string `json:"token"`
}

type Config struct {
	MCPHTTP           MCPHTTPConfig `json:"mcpHttp"`
	Theme             string        `json:"theme"`
	Width             string        `json:"width"`
	FontSize          int           `json:"fontSize"`
	CheckUpdates      bool          `json:"checkUpdates"`
	ShowHidden        bool          `json:"showHidden"`
	Roots             []string      `json:"roots"`
	AgentAllowedRoots []string      `json:"agentAllowedRoots"`
	LargeFileBytes    int           `json:"largeFileBytes"`
	LargeFileLines    int           `json:"largeFileLines"`
}
type Window struct {
	X         int  `json:"x"`
	Y         int  `json:"y"`
	Width     int  `json:"width"`
	Height    int  `json:"height"`
	Maximized bool `json:"maximized"`
}
type Session struct {
	Tabs           []string `json:"tabs"`
	ActivePath     string   `json:"activePath"`
	RecentPaths    []string `json:"recentPaths"`
	CollapsedRoots []string `json:"collapsedRoots"`
	ExpandedDirs   []string `json:"expandedDirs"`
	LeftOpen       bool     `json:"leftOpen"`
	RightOpen      bool     `json:"rightOpen"`
	LeftWidth      int      `json:"leftWidth"`
	RightWidth     int      `json:"rightWidth"`
	Window         Window   `json:"window"`
}
type Store struct {
	dir string
	mu  sync.Mutex
}

func ResolveDataDir(executable string) (string, error) {
	dir := filepath.Dir(executable)
	info, err := os.Stat(filepath.Join(dir, "data"))
	_, flagErr := os.Stat(filepath.Join(dir, "portable.flag"))
	if (err == nil && info.IsDir()) || flagErr == nil {
		return filepath.Join(dir, "data"), nil
	}
	config, err := os.UserConfigDir()
	if err != nil {
		return "", errs.Wrap(err, "CONFIG_ERROR", "无法定位应用数据目录。")
	}
	return filepath.Join(config, "Kern"), nil
}
func New(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, errs.Wrap(err, "CONFIG_ERROR", "无法创建应用数据目录。")
	}
	canonical, err := platform.Canonical(dir)
	if err != nil {
		return nil, err
	}
	return &Store{dir: canonical}, nil
}
func (s *Store) Dir() string { return s.dir }
func DefaultConfig() Config {
	return Config{MCPHTTP: MCPHTTPConfig{Port: 27182}, Theme: "light", Width: "standard", FontSize: 15, CheckUpdates: true, Roots: []string{}, AgentAllowedRoots: []string{}, LargeFileBytes: 524288, LargeFileLines: 5000}
}
func DefaultSession() Session {
	return Session{Tabs: []string{}, CollapsedRoots: []string{}, LeftOpen: true, RightOpen: true, LeftWidth: 236, RightWidth: 210, Window: Window{Width: 1280, Height: 820}}
}
func (s *Store) LoadConfig() (Config, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	config := DefaultConfig()
	err := s.read("config.json", &config)
	if err == nil {
		err = validate(config)
	}
	return config, err
}
func (s *Store) LoadSession() (Session, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	session := DefaultSession()
	err := s.read("session.json", &session)
	return session, err
}
func (s *Store) read(name string, target any) error {
	data, err := os.ReadFile(filepath.Join(s.dir, name))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return errs.Wrap(err, "CONFIG_ERROR", "无法读取应用设置。")
	}
	if err = json.Unmarshal(data, target); err != nil {
		return errs.New("CONFIG_ERROR", "设置文件损坏，请修复后重试；原文件未被覆盖。", map[string]string{"path": filepath.Join(s.dir, name), "cause": err.Error()})
	}
	return nil
}
func validate(c Config) error {
	if (c.Theme != "light" && c.Theme != "dark") || (c.Width != "standard" && c.Width != "wide" && c.Width != "full") || c.FontSize < 10 || c.FontSize > 32 {
		return errs.New("CONFIG_ERROR", "设置值不在支持范围内。", nil)
	}
	return nil
}
func (s *Store) UpdateConfig(ctx context.Context, c Config) error {
	if err := validate(c); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.write(ctx, "config.json", c)
}

// ChangeConfig performs a read/modify/write under one lock so independent preferences
// and workspace mutations cannot overwrite one another with stale full snapshots.
func (s *Store) ChangeConfig(ctx context.Context, change func(*Config) error) (Config, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c := DefaultConfig()
	if err := s.read("config.json", &c); err != nil {
		return c, err
	}
	if err := change(&c); err != nil {
		return c, err
	}
	if err := validate(c); err != nil {
		return c, err
	}
	return c, s.write(ctx, "config.json", c)
}
func (s *Store) SaveSession(ctx context.Context, session Session) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(session.RecentPaths) > 50 {
		session.RecentPaths = session.RecentPaths[:50]
	}
	return s.write(ctx, "session.json", session)
}
func (s *Store) write(ctx context.Context, name string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err == nil {
		err = platform.AtomicWrite(ctx, filepath.Join(s.dir, name), append(data, '\n'), 0600)
	}
	return errs.Wrap(err, "SAVE_FAILED", "无法保存应用状态。")
}
