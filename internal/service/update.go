package service

import (
	"context"
	"github.com/lyone0x/kern/internal/platform"
	"github.com/lyone0x/kern/internal/update"
)

type UpdateService struct {
	Updates        *update.Manager
	PrepareInstall func(context.Context) error
	CancelInstall  func()
	CommitInstall  func(context.Context) error
}

func (s *UpdateService) Prepare(ctx context.Context) error         { return s.PrepareInstall(ctx) }
func (s *UpdateService) AbortInstall()                             { s.CancelInstall() }
func (s *UpdateService) Install(ctx context.Context) error         { return s.CommitInstall(ctx) }
func (s *UpdateService) GetState() update.State                    { return s.Updates.State() }
func (s *UpdateService) Check(ctx context.Context) update.State    { return s.Updates.Check(ctx, true) }
func (s *UpdateService) Download(ctx context.Context) update.State { return s.Updates.Download(ctx) }
func (s *UpdateService) Cancel()                                   { s.Updates.Cancel() }
func (s *UpdateService) SetAutomatic(value bool) error             { return s.Updates.SetAutomatic(value) }
func (s *UpdateService) RevealDownload(ctx context.Context) error {
	file, e := s.Updates.VerifiedPath(ctx)
	if e != nil {
		return e
	}
	return platform.Reveal(file)
}
