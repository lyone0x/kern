// kern-cli emits a single CLI envelope or a stream of MCP protocol frames.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/signal"

	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/buildinfo"
	"github.com/lyone0x/kern/internal/cli"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/ipc"
	"github.com/lyone0x/kern/internal/mcp"
	"github.com/lyone0x/kern/internal/platform"
)

func main() {
	if exe, e := os.Executable(); e == nil {
		if e = platform.CheckInstallationUpdate(exe); e != nil {
			if len(os.Args) == 2 && os.Args[1] == "mcp" {
				fmt.Fprintln(os.Stderr, e)
			} else {
				_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"ok": false, "error": json.RawMessage(errs.Marshal(e))})
			}
			os.Exit(2)
		}
	}
	if len(os.Args) == 2 && os.Args[1] == "mcp" {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
		err := mcp.Serve(ctx, route, buildinfo.Version)
		stop()
		if err != nil && !errors.Is(err, context.Canceled) {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return // stdout belongs exclusively to the MCP transport
	}
	data, err := run(os.Args[1:])
	reply := map[string]any{"ok": true, "data": data}
	code := 0
	if err != nil {
		reply = map[string]any{"ok": false, "error": json.RawMessage(errs.Marshal(err))}
		code = 2
	}
	if err = json.NewEncoder(os.Stdout).Encode(reply); err != nil {
		fmt.Fprintln(os.Stderr, err)
		code = 1
	}
	os.Exit(code)
}
func run(args []string) (any, error) {
	if len(args) == 1 && (args[0] == "--version" || args[0] == "version") {
		return map[string]string{"name": "kern-cli", "version": buildinfo.Version}, nil
	}
	if len(args) < 2 || args[0] != "cli" {
		return nil, errs.New("UNSUPPORTED_COMMAND", "使用 kern-cli cli <command> --json、kern-cli mcp 或 --version。", nil)
	}
	return route(context.Background(), args[1:])
}

func route(parent context.Context, args []string) (any, error) {
	ctx, cancel := context.WithTimeout(parent, ipc.CallTimeout)
	defer cancel()
	return ipc.RouteCLI(ctx, args, offline)
}

// Resolve settings only after the OS has established that there is no desktop.
func offline(ctx context.Context, args []string) (any, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	dir, err := appstate.ResolveDataDir(exe)
	if err != nil {
		return nil, err
	}
	store, err := appstate.New(dir)
	if err != nil {
		return nil, err
	}
	return (cli.Runner{Store: store}).Dispatch(ctx, args)
}
