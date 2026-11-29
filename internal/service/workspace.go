package service

import (
	"context"
	"github.com/lyone0x/kern/internal/workspace"
	"path/filepath"
)

type WorkspaceService struct {
	LockFiles         fileLane
	Workspace         *workspace.Service
	RootsChanged      func(context.Context, []string)
	EntriesChanged    func([]string)
	VisibilityChanged func(context.Context, bool)
}

func (s *WorkspaceService) rootsChanged(ctx context.Context, roots []string, err error) ([]string, error) {
	if err == nil && s.RootsChanged != nil {
		s.RootsChanged(ctx, roots)
	}
	return roots, err
}

func (s *WorkspaceService) GetWorkspaces() ([]string, error) { return s.Workspace.GetWorkspaces() }
func (s *WorkspaceService) AddRoot(ctx context.Context, path string) ([]string, error) {
	unlock, lockErr := s.LockFiles.enter(ctx)
	if lockErr != nil {
		return nil, lockErr
	}
	defer unlock()
	roots, err := s.Workspace.AddRoot(ctx, path)
	return s.rootsChanged(ctx, roots, err)
}
func (s *WorkspaceService) RemoveRoot(ctx context.Context, path string) ([]string, error) {
	unlock, lockErr := s.LockFiles.enter(ctx)
	if lockErr != nil {
		return nil, lockErr
	}
	defer unlock()
	roots, err := s.Workspace.RemoveRoot(ctx, path)
	return s.rootsChanged(ctx, roots, err)
}
func (s *WorkspaceService) PinFileDir(ctx context.Context, path string) ([]string, error) {
	unlock, lockErr := s.LockFiles.enter(ctx)
	if lockErr != nil {
		return nil, lockErr
	}
	defer unlock()
	roots, err := s.Workspace.PinFileDir(ctx, path)
	return s.rootsChanged(ctx, roots, err)
}
func (s *WorkspaceService) SetShowHidden(ctx context.Context, show bool) error {
	if err := s.Workspace.SetShowHidden(ctx, show); err != nil {
		return err
	}
	if s.VisibilityChanged != nil {
		s.VisibilityChanged(ctx, show)
	}
	return nil
}
func (s *WorkspaceService) ListDir(ctx context.Context, path string) ([]workspace.Entry, error) {
	return s.Workspace.ListDir(ctx, path)
}
func (s *WorkspaceService) CreateEntry(ctx context.Context, parent, name string, isDir bool) (workspace.Entry, error) {
	unlock, lockErr := s.LockFiles.enter(ctx)
	if lockErr != nil {
		return workspace.Entry{}, lockErr
	}
	defer unlock()
	result, err := s.Workspace.CreateEntry(ctx, parent, name, isDir)
	if err == nil && s.EntriesChanged != nil {
		s.EntriesChanged([]string{parent})
	}
	return result, err
}
func (s *WorkspaceService) RenameEntry(ctx context.Context, path, name string) (workspace.Entry, error) {
	unlock, lockErr := s.LockFiles.enter(ctx)
	if lockErr != nil {
		return workspace.Entry{}, lockErr
	}
	defer unlock()
	result, err := s.Workspace.RenameEntry(ctx, path, name)
	if err == nil && s.EntriesChanged != nil {
		s.EntriesChanged([]string{filepath.Dir(path)})
	}
	return result, err
}
func (s *WorkspaceService) TrashEntry(ctx context.Context, path string) error {
	unlock, lockErr := s.LockFiles.enter(ctx)
	if lockErr != nil {
		return lockErr
	}
	defer unlock()
	err := s.Workspace.TrashEntry(ctx, path)
	if err == nil && s.EntriesChanged != nil {
		s.EntriesChanged([]string{filepath.Dir(path)})
	}
	return err
}
func (s *WorkspaceService) RevealInExplorer(path string) error {
	return s.Workspace.RevealInExplorer(path)
}
