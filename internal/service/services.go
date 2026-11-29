// Package service exposes the core through typed desktop binding boundaries.
package service

import (
	"bytes"
	"context"
	"github.com/lyone0x/kern/internal/appstate"
	"github.com/lyone0x/kern/internal/assets"
	"github.com/lyone0x/kern/internal/document"
	"github.com/lyone0x/kern/internal/platform"
)

type fileLane func(context.Context) (func(), error)

func (g fileLane) enter(ctx context.Context) (func(), error) {
	if g == nil {
		return func() {}, nil
	}
	return g(ctx)
}

type DocumentService struct {
	LockFiles  fileLane
	Documents  *document.Service
	Assets     *assets.Service
	TrackPaths func(context.Context, []string) error
	Saved      func(string)
}

func (s *DocumentService) TrackOpenPaths(ctx context.Context, paths []string) error {
	if s.TrackPaths == nil {
		return nil
	}
	canonical := make([]string, 0, len(paths))
	for _, path := range paths {
		resolved, err := platform.Canonical(path)
		if err != nil {
			return err
		}
		canonical = append(canonical, resolved)
	}
	if s.Assets != nil {
		s.Assets.SetOpenPaths(canonical)
	}
	return s.TrackPaths(ctx, canonical)
}

func (s *DocumentService) Open(ctx context.Context, path string) (document.Document, error) {
	result, err := s.Documents.Open(ctx, path)
	if err == nil && s.Assets != nil {
		s.Assets.Opened(result.Path)
	}
	return result, err
}
func (s *DocumentService) SaveImageAsset(ctx context.Context, path, name string, data []byte) (string, error) {
	return s.Assets.Save(ctx, path, name, bytes.NewReader(data))
}
func (s *DocumentService) ResolveImagePath(ctx context.Context, path, reference string) (string, error) {
	return s.Assets.Resolve(ctx, path, reference)
}
func (s *DocumentService) Reload(ctx context.Context, path string) (document.Document, error) {
	return s.Documents.Open(ctx, path)
}
func (s *DocumentService) Save(ctx context.Context, request document.SaveRequest) (document.Document, error) {
	unlock, err := s.LockFiles.enter(ctx)
	if err != nil {
		return document.Document{}, err
	}
	defer unlock()
	result, err := s.Documents.Save(ctx, request)
	if err == nil && s.Assets != nil {
		s.Assets.Opened(result.Path)
	}
	if err == nil && s.Saved != nil {
		s.Saved(result.Path)
	}
	return result, err
}
func (s *DocumentService) SaveAs(ctx context.Context, request document.SaveRequest) (document.Document, error) {
	return s.Save(ctx, request)
}

type ConfigService struct {
	State         *appstate.Store
	CaptureWindow func() appstate.Window
	SessionSaved  func(appstate.Session)
}

func (s *ConfigService) LoadConfig() (appstate.Config, error) { return s.State.LoadConfig() }
func (s *ConfigService) UpdateConfig(ctx context.Context, c appstate.Config) error {
	_, err := s.State.ChangeConfig(ctx, func(current *appstate.Config) error {
		current.Theme, current.Width, current.FontSize = c.Theme, c.Width, c.FontSize
		current.AutoSave, current.AutoSaveDelay = c.AutoSave, c.AutoSaveDelay
		return nil
	})
	return err
}
func (s *ConfigService) LoadSession() (appstate.Session, error) { return s.State.LoadSession() }
func (s *ConfigService) SaveSession(ctx context.Context, session appstate.Session) error {
	if s.CaptureWindow != nil {
		session.Window = s.CaptureWindow()
	}
	if err := s.State.SaveSession(ctx, session); err != nil {
		return err
	}
	if s.SessionSaved != nil {
		s.SessionSaved(session)
	}
	return nil
}
