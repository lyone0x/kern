package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"

	"github.com/lyone0x/kern/frontend"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/assets"
	"github.com/lyone0x/kern/internal/cli"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/ipc"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/search"
	"github.com/lyone0x/kern/internal/service"
	"github.com/lyone0x/kern/internal/watcher"
	"github.com/lyone0x/kern/internal/workspace"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	dataDir := flag.String("data-dir", "", "Use an isolated application data directory")
	debugPort := flag.Int("debug-port", 0, "Local WebView debugging port (development builds only)")
	flag.Parse()
	paths, err := launchPaths(flag.Args(), true)
	if err != nil {
		return err
	}
	listener, err := ipc.ClaimDesktop(context.Background(), paths)
	if err != nil || listener == nil {
		return err
	} // second launch has already been delivered
	defer func() {
		if listener != nil {
			_ = listener.Close()
		}
	}()
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	if *dataDir == "" {
		*dataDir, err = appstate.ResolveDataDir(executable)
		if err != nil {
			return err
		}
	}
	state, err := appstate.New(*dataDir)
	if err != nil {
		return err
	}
	releaseWriter, err := platform.AcquireWriterLease(state.Dir())
	if err != nil {
		return err
	}
	defer releaseWriter()
	config, err := state.LoadConfig()
	if err != nil {
		return err
	}
	session, err := state.LoadSession()
	if err != nil {
		return err
	}
	logFile, err := os.OpenFile(filepath.Join(state.Dir(), "kern.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer logFile.Close()
	logger := slog.New(slog.NewTextHandler(logFile, nil))
	slog.SetDefault(logger)
	files, err := fs.Sub(frontend.Assets, "dist")
	if err != nil {
		return err
	}
	marker, err := fs.ReadFile(files, "kern-platform.json")
	var built struct {
		Platform string `json:"platform"`
	}
	if err != nil || json.Unmarshal(marker, &built) != nil || built.Platform != "wails" {
		return fmt.Errorf("desktop assets are missing or built for the browser preview; run npm --prefix frontend run build:desktop before compiling Kern")
	}
	var app *application.App
	searchIndex := search.NewIndex(func() {
		if app != nil {
			app.Event.Emit("search:index_changed")
		}
	})
	defer searchIndex.Close()
	searcher := &search.Searcher{Index: searchIndex, FirstPage: func(id string, matches []search.Match) {
		app.Event.Emit("search:first_page", map[string]any{"requestId": id, "matches": matches})
	}}
	defer searcher.Cancel("")
	searchService := &service.SearchService{Search: searcher}
	images := assets.New(func() ([]string, error) { current, err := state.LoadConfig(); return current.Roots, err })
	agents := agent.NewSession(state.Dir())
	runner := &cli.Runner{Store: state, Online: true, Agent: agents}
	agentService := &service.AgentService{Runner: runner}
	docService := &service.DocumentService{Documents: document.New(), Assets: images, LockFiles: agents.Lock}
	configService := &service.ConfigService{State: state}
	workspaceService := &service.WorkspaceService{Workspace: workspace.New(state), LockFiles: agents.Lock}
	windowService := &WindowService{initialPaths: paths}
	var allowClose atomic.Bool
	app = application.New(application.Options{
		Name: "Kern", Description: "本地 Markdown 编辑器", Logger: logger,
		Assets:       application.AssetOptions{Handler: application.AssetFileServerFS(files), Middleware: images.Middleware},
		Services:     []application.Service{application.NewService(docService), application.NewService(configService), application.NewService(windowService), application.NewService(workspaceService), application.NewService(searchService), application.NewService(agentService)},
		MarshalError: errs.Marshal,
		Windows:      application.WindowsOptions{WebviewUserDataPath: filepath.Join(state.Dir(), "webview"), AdditionalBrowserArgs: debugBrowserArgs(*debugPort)},
	})
	fileWatcher, err := watcher.New(watcher.Callbacks{
		File: func(change watcher.FileChange) { app.Event.Emit("document:external_changed", change) },
		Tree: func(change watcher.TreeChange) {
			searchIndex.Refresh(change.ChangedDirs)
			app.Event.Emit("workspace:tree_changed", change)
		},
		Error: func(err error) {
			logger.Error("file watching failed", "error", err)
			app.Event.Emit("workspace:watch_error", map[string]string{"message": "文件监听暂不可用，请重新打开目录或重启应用。"})
		},
	})
	if err != nil {
		return err
	}
	defer fileWatcher.Close()
	agents.Ask = func(p agent.Probe) { app.Event.Emit("agent:probe", p) }
	agents.Release = func(p agent.Probe) { app.Event.Emit("agent:release", p) }
	agents.BeforeWrite = fileWatcher.MarkWrite
	agents.Changed = func(r agent.Record) {
		app.Event.Emit("agent:activity", r)
		if r.Status == "staged" {
			app.Event.Emit("agent:patch_staged", r)
		}
		if r.Status == "applied" {
			searchIndex.Refresh([]string{filepath.Dir(r.Path)})
			app.Event.Emit("document:agent_updated", r)
		}
	}
	docService.Documents.BeforeWrite = fileWatcher.MarkWrite
	docService.Saved = searchIndex.Saved
	workspaceService.EntriesChanged = searchIndex.Refresh
	if err = searchIndex.SetRoots(config.Roots); err != nil {
		return err
	}
	searchIndex.SetExtras(session.RecentPaths)
	docService.TrackPaths = func(ctx context.Context, paths []string) error {
		// This also seeds roots after frontend listeners are attached.
		current, err := state.LoadConfig()
		if err != nil {
			return err
		}
		if err = searchIndex.SetRoots(current.Roots); err != nil {
			return err
		}
		recent, err := state.LoadSession()
		if err != nil {
			return err
		}
		searchIndex.SetExtras(append(paths, recent.RecentPaths...))
		if err = fileWatcher.SetRoots(ctx, current.Roots); err != nil {
			return err
		}
		return fileWatcher.SetFiles(ctx, paths)
	}
	workspaceService.RootsChanged = func(ctx context.Context, roots []string) {
		if err := searchIndex.SetRoots(roots); err != nil {
			logger.Error("workspace index failed", "error", err)
		}
		if err := fileWatcher.SetRoots(ctx, roots); err != nil {
			logger.Error("workspace watch failed", "error", err)
		}
	}
	size := session.Window
	if size.Width < 640 {
		size.Width = 1280
	}
	if size.Height < 480 {
		size.Height = 820
	}
	background := application.NewRGB(233, 235, 239)
	if config.Theme == "dark" {
		background = application.NewRGB(30, 33, 39)
	}
	initialPosition := application.WindowCentered
	if _, statErr := os.Stat(filepath.Join(state.Dir(), "session.json")); statErr == nil {
		initialPosition = application.WindowXY
	}
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name: "kern", Title: "Kern", Width: size.Width, Height: size.Height, MinWidth: 640, MinHeight: 480, Frameless: true,
		InitialPosition: initialPosition, X: size.X, Y: size.Y,
		BackgroundType: application.BackgroundTypeSolid, BackgroundColour: background, URL: "/", DefaultContextMenuDisabled: true,
	})
	if size.Maximized {
		window.Maximise()
	}
	var geometryMu sync.Mutex
	normal := size
	captureNormal := func() {
		if window.IsMaximised() || window.IsMinimised() {
			return
		}
		x, y := window.Position()
		w, h := window.Size()
		geometryMu.Lock()
		normal = appstate.Window{X: x, Y: y, Width: w, Height: h}
		geometryMu.Unlock()
	}
	window.OnWindowEvent(events.Common.WindowDidMove, func(*application.WindowEvent) { captureNormal() })
	window.OnWindowEvent(events.Common.WindowDidResize, func(*application.WindowEvent) { captureNormal() })
	configService.CaptureWindow = func() appstate.Window {
		captureNormal()
		maximized := window.IsMaximised()
		geometryMu.Lock()
		defer geometryMu.Unlock()
		result := normal
		result.Maximized = maximized
		return result
	}
	windowService.app = app
	windowService.window = window
	windowService.allowClose = &allowClose
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !allowClose.Load() {
			e.Cancel()
			app.Event.Emit("app:close_requested")
		}
	})
	runner.HumanOpen = func(path string, line int) error {
		if e := windowService.opens.enqueueAt([]string{path}, line); e != nil {
			return e
		}
		app.Event.Emit("app:open_files", map[string]any{"paths": []string{path}})
		return nil
	}
	server := ipc.Serve(listener, ipc.Handler{Dispatch: runner.Dispatch, Activate: windowService.activate})
	listener = nil // server owns it; stop all dispatches before releasing the writer lease
	defer server.Close()
	return app.Run()
}
