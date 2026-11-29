package main

import (
	"sync/atomic"

	"github.com/lyone0x/kern/internal/buildinfo"
	"github.com/lyone0x/kern/internal/errs"
	"github.com/wailsapp/wails/v3/pkg/application"
)

type WindowService struct {
	app           *application.App
	window        *application.WebviewWindow
	allowClose    *atomic.Bool
	initialPaths  []string
	opens         openInbox
	confirmUpdate func() error
}

func (s *WindowService) Minimize()       { s.window.Minimise() }
func (s *WindowService) ToggleMaximize() { s.window.ToggleMaximise() }
func (s *WindowService) Close() error {
	if err := s.opens.beginClose(); err != nil {
		return err
	}
	s.allowClose.Store(true)
	s.window.Close()
	return nil
}
func (s *WindowService) PickFile() (string, error) {
	return dialogResult(s.app.Dialog.OpenFile().SetTitle("打开 Markdown 文档").AddFilter("Markdown 文档", "*.md;*.markdown").CanChooseFiles(true).AttachToWindow(s.window).PromptForSingleSelection())
}
func (s *WindowService) PickFolder() (string, error) {
	return dialogResult(s.app.Dialog.OpenFile().SetTitle("添加笔记目录").CanChooseDirectories(true).CanChooseFiles(false).AttachToWindow(s.window).PromptForSingleSelection())
}
func (s *WindowService) PickSaveFile(name string) (string, error) {
	return dialogResult(s.app.Dialog.SaveFile().SetFilename(name).AddFilter("Markdown 文档", "*.md;*.markdown").CanCreateDirectories(true).AttachToWindow(s.window).PromptForSingleSelection())
}

// Wails 3.1.0 keeps its cancellation sentinel in an internal package, so it
// cannot be imported here. Normalize exactly that pinned SDK result at the host
// boundary; frontend code never interprets raw English errors.
func dialogResult(path string, err error) (string, error) {
	if err != nil && err.Error() == "cancelled by user" {
		return "", nil
	}
	if err != nil {
		return "", errs.Wrap(err, "DIALOG_FAILED", "文件选择未完成，请重试。")
	}
	return path, nil
}

func (s *WindowService) Ready() error {
	if s.confirmUpdate != nil {
		return s.confirmUpdate()
	}
	return nil
}
func (s *WindowService) GetAppInfo() map[string]any {
	return map[string]any{"name": "Kern", "version": buildinfo.Version, "initialPaths": s.initialPaths}
}
