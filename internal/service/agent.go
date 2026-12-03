package service

import (
	"context"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/toolcall"
)

type AgentService struct{ Runner *toolcall.Runner }

func (s *AgentService) GetSessionState() (agent.State, error) { return s.Runner.Agent.State() }
func (s *AgentService) RetryRecovery(ctx context.Context) error {
	return s.Runner.Agent.RetryRecovery(ctx)
}
func (s *AgentService) ArchiveTask(ctx context.Context, id string, archived bool) error {
	return s.Runner.Agent.ArchiveTask(ctx, id, archived)
}
func (s *AgentService) SetPaused(ctx context.Context, paused bool) error {
	return s.Runner.Agent.SetPaused(ctx, paused)
}
func (s *AgentService) SetTaskPaused(ctx context.Context, taskID string, paused bool) error {
	return s.Runner.Agent.SetTaskPaused(ctx, taskID, paused)
}
func (s *AgentService) AnswerProbe(id string, status agent.Human) { s.Runner.Agent.Answer(id, status) }
func (s *AgentService) MergePatch(ctx context.Context, id, version, draft string) (string, error) {
	return s.Runner.Merge(ctx, id, version, draft)
}
func (s *AgentService) FinishPatch(ctx context.Context, id string, accepted bool) error {
	unlock, err := s.Runner.Agent.Lock(ctx)
	if err != nil {
		return err
	}
	defer unlock()
	return s.Runner.Agent.Finish(id, accepted)
}
func (s *AgentService) RollbackActivity(ctx context.Context, id string) error {
	return s.Runner.Rollback(ctx, id)
}

func (s *AgentService) InspectActivity(ctx context.Context, id string) (toolcall.Inspection, error) {
	return s.Runner.InspectActivity(ctx, id)
}

func (s *AgentService) TakeOverToHuman(ctx context.Context, id string) error {
	return s.Runner.AuthorizeTakeover(ctx, id)
}
