package service

import (
	"context"
	"github.com/lyone0x/kern/internal/mcp"
)

// MCPService is a desktop-only configuration boundary; tokens are never exposed
// by MCP tools or by the unauthenticated health endpoint.
type MCPService struct{ HTTP *mcp.HTTPServer }

func (s *MCPService) GetState() mcp.HTTPState { return s.HTTP.State() }
func (s *MCPService) Configure(ctx context.Context, enabled bool, port int) (mcp.HTTPState, error) {
	return s.HTTP.Configure(ctx, enabled, port)
}
func (s *MCPService) ResetToken(ctx context.Context) (mcp.HTTPState, error) {
	return s.HTTP.ResetToken(ctx)
}
