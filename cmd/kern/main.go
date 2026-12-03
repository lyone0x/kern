package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"

	"github.com/lyone0x/kern/frontend"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/assets"
	"github.com/lyone0x/kern/internal/buildinfo"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/mcp"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/search"
	"github.com/lyone0x/kern/internal/service"
	"github.com/lyone0x/kern/internal/toolcall"
	"github.com/lyone0x/kern/internal/update"
	"github.com/lyone0x/kern/internal/watcher"
	"github.com/lyone0x/kern/internal/workspace"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

func main() {
	if len(os.Args) == 3 && os.Args[1] == "--recover-update" {
		if e := update.RunRecoveryHelper(os.Args[2]); e != nil {
			fmt.Fprintln(os.Stderr, e)
			os.Exit(2)
		}
		return
	}
	if len(os.Args) == 3 && os.Args[1] == "--apply-update" {
		if e := update.RunInstallerHelper(os.Args[2]); e != nil {
			fmt.Fprintln(os.Stderr, e)
			os.Exit(2)
		}
		return
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	dataDir := flag.String("data-dir", "", "Use an isolated application data directory")
	debugPort := flag.Int("debug-port", 0, "Local WebView debugging port (development builds only)")
	updateConfirm := flag.String("update-confirm", "", "Confirm an installed update")
	flag.Parse()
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
	if recovering, e := update.RecoverInterruptedInstallation(executable, *dataDir, *updateConfirm); e != nil || recovering {
		return e
	}
	if err = update.CheckUpdateConfirmation(executable, *dataDir, *updateConfirm); err != nil {
		return err
	}
	paths, err := launchPaths(flag.Args(), true)
	if err != nil {
		return err
	}
	identity, _, err := platform.UserIdentity()
	if err != nil {
		return err
	}
	state, err := appstate.New(*dataDir)
	if err != nil {
		return err
	}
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
	runner := &toolcall.Runner{Store: state, Agent: agents}
	agentService := &service.AgentService{Runner: runner}
	// Dispatch has a value receiver. Resolve it at call time so callbacks wired
	// below (notably HumanOpen) are present when the HTTP listener starts.
	mcpHTTP := mcp.NewHTTPServer(state, func(ctx context.Context, args []string) (any, error) {
		return runner.Dispatch(ctx, args)
	}, buildinfo.Version)
	mcpService := &service.MCPService{HTTP: mcpHTTP}
	updates := update.New(state, debugUpdateOptions(update.Options{Current: buildinfo.Version, Kind: update.InstallationKind(executable), Arch: runtime.GOARCH}, *debugPort))
	defer updates.Close()
	updateService := &service.UpdateService{Updates: updates}
	docService := &service.DocumentService{Documents: document.New(), Assets: images, LockFiles: agents.Lock}
	configService := &service.ConfigService{State: state, SessionSaved: func(session appstate.Session) {
		searchIndex.SetRecent(session.RecentPaths[:min(50, len(session.RecentPaths))])
	}}
	workspaceService := &service.WorkspaceService{Workspace: workspace.New(state), LockFiles: agents.Lock}
	windowService := &WindowService{initialPaths: paths}
	coordinator := &updateCoordinator{updates: updates, agents: agents, window: windowService, exe: executable, key: debugInstallKey(*debugPort), debugPort: *debugPort}
	updateService.PrepareInstall = coordinator.Prepare
	updateService.CancelInstall = coordinator.Cancel
	updateService.CommitInstall = coordinator.Commit
	windowService.confirmUpdate = func() error { return update.ConfirmInstallation(state.Dir(), *updateConfirm, buildinfo.Version) }
	var allowClose atomic.Bool
	openData, _ := json.Marshal(paths)
	app = application.New(application.Options{
		Name: "Kern", Description: "本地 Markdown 编辑器", Logger: logger,
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID:       "kern.desktop." + identity,
			AdditionalData: map[string]string{"openPaths": string(openData)},
			OnSecondInstanceLaunch: func(data application.SecondInstanceData) {
				var names []string
				if json.Unmarshal([]byte(data.AdditionalData["openPaths"]), &names) != nil {
					return
				}
				checked, e := launchPaths(names, false)
				if e != nil {
					logger.Warn("invalid desktop open request")
					return
				}
				if e = windowService.opens.enqueue(checked); e != nil {
					logger.Warn("desktop open request refused", "error", e)
					return
				}
				if app != nil {
					app.Event.Emit("app:open_files", map[string]any{"paths": checked})
				}
			},
		},
		Assets:       application.AssetOptions{Handler: application.AssetFileServerFS(files), Middleware: images.Middleware},
		Services:     []application.Service{application.NewService(docService), application.NewService(configService), application.NewService(windowService), application.NewService(workspaceService), application.NewService(searchService), application.NewService(agentService), application.NewService(updateService), application.NewService(mcpService)},
		MarshalError: errs.Marshal,
		Windows:      application.WindowsOptions{WebviewUserDataPath: filepath.Join(state.Dir(), "webview"), AdditionalBrowserArgs: debugBrowserArgs(*debugPort)},
	})
	releaseWriter, err := platform.AcquireWriterLease(state.Dir())
	if err != nil {
		return err
	}
	defer releaseWriter()
	updates.Changed = func(state update.State) { app.Event.Emit("update:state", state) }
	updates.Start()
	fileWatcher, err := watcher.New(watcher.Callbacks{
		File:   func(change watcher.FileChange) { app.Event.Emit("document:external_changed", change) },
		Assets: func(paths []string) { app.Event.Emit("assets:changed", paths) },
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
	images.Read = func(doc, image string) {
		if err := fileWatcher.TrackAsset(context.Background(), doc, image); err != nil {
			logger.Warn("image watching failed", "error", err)
		}
	}
	if err = fileWatcher.SetShowHidden(context.Background(), config.ShowHidden); err != nil {
		return err
	}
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
	docService.Saved = func(path string) {
		searchIndex.Saved(path)
		if err := agents.ConfirmSaved(path); err != nil {
			logger.Error("proposal recovery cleanup failed", "error", err)
		}
		agents.Notify()
	}
	workspaceService.EntriesChanged = searchIndex.Refresh
	if err = searchIndex.SetRoots(config.Roots); err != nil {
		return err
	}
	searchIndex.SetShowHidden(config.ShowHidden)
	searchIndex.SetRecent(session.RecentPaths)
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
		searchIndex.SetExtras(paths)
		searchIndex.SetRecent(recent.RecentPaths)
		// Open files retain priority even if broad directory discovery hits its cap.
		fileErr := fileWatcher.SetFiles(ctx, paths)
		return errors.Join(fileErr, fileWatcher.SetRoots(ctx, current.Roots))
	}
	workspaceService.VisibilityChanged = func(ctx context.Context, show bool) {
		searcher.Cancel("")
		searchIndex.SetShowHidden(show)
		// Invalidate the UI immediately; index completion emits the next revision.
		app.Event.Emit("search:index_changed")
		if current, err := state.LoadConfig(); err == nil {
			app.Event.Emit("workspace:tree_changed", watcher.TreeChange{ChangedDirs: current.Roots})
		}
		if err := fileWatcher.SetShowHidden(ctx, show); err != nil {
			logger.Error("visibility watch failed", "error", err)
			app.Event.Emit("workspace:watch_error", map[string]string{"message": err.Error()})
		}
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
	// All editor probes and routes are wired before remote clients can connect.
	if e := mcpHTTP.Start(context.Background()); e != nil {
		logger.Warn("MCP listener unavailable", "error", e)
	}
	defer mcpHTTP.Close()
	return app.Run()
}
