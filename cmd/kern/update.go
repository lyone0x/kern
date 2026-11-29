package main

import (
	"context"
	"sync"

	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/lyone0x/kern/internal/update"
)

// Coordinates one explicit update request. No installed file changes until the
// editor has successfully saved its session and closed the original window.
type updateCoordinator struct {
	mu        sync.Mutex
	updates   *update.Manager
	agents    *agent.Session
	window    *WindowService
	exe, key  string
	debugPort int
	prepared  *update.PreparedInstall
	release   func()
}

func (c *updateCoordinator) Prepare(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.prepared != nil {
		return errs.New("UPDATE_BUSY", "更新已在准备中。", nil)
	}
	release, e := c.agents.ReserveUpdate(ctx)
	if e != nil {
		return e
	}
	prepared, e := c.updates.PrepareInstallation(ctx, c.exe, c.key, c.debugPort)
	if e != nil {
		release()
		return e
	}
	c.prepared, c.release = prepared, release
	return nil
}
func (c *updateCoordinator) Cancel() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.prepared != nil {
		c.prepared.Cancel()
		c.prepared = nil
	}
	if c.release != nil {
		c.release()
		c.release = nil
	}
}
func (c *updateCoordinator) Commit(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.prepared == nil {
		return errs.New("UPDATE_NOT_READY", "更新尚未准备，请重试。", nil)
	}
	if e := c.window.opens.beginClose(); e != nil {
		return e
	}
	if e := c.prepared.Launch(ctx); e != nil {
		c.window.opens.cancelClose()
		return e
	}
	c.window.allowClose.Store(true)
	c.window.window.Close()
	return nil
}
