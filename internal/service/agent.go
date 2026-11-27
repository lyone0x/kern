package service

import (
	"context"
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/cli"
)

type AgentService struct{ Runner *cli.Runner }

func (s *AgentService) GetSessionState() (agent.State, error) { return s.Runner.Agent.State() }
func (s *AgentService) SetPaused(ctx context.Context, paused bool) error {
	return s.Runner.Agent.SetPaused(ctx, paused)
}
func (s *AgentService) AnswerProbe(id string, status agent.Human) { s.Runner.Agent.Answer(id, status) }
func (s *AgentService) MergePatch(ctx context.Context, id, version, draft string) (string, error) {
	return s.Runner.Merge(ctx, id, version, draft)
}
func (s *AgentService) FinishPatch(id string, accepted bool) error {
	return s.Runner.Agent.Finish(id, accepted)
}
func (s *AgentService) RollbackActivity(ctx context.Context, id string) error {
	return s.Runner.Rollback(ctx, id)
}

func (s *AgentService) InspectActivity(ctx context.Context, id string) (cli.Inspection, error) {
	return s.Runner.InspectActivity(ctx, id)
}

func (s *AgentService) TakeOverToHuman(ctx context.Context, id string) error {
	return s.Runner.AuthorizeTakeover(ctx, id)
}
