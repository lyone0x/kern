import type { MCPPort } from './mcpContract'
const api = () => import('../../bindings/github.com/lyone0x/kern/internal/service/mcpservice')
export const desktopMCP: MCPPort = {
  state: async () => (await api()).GetState(),
  configure: async (enabled, port) => (await api()).Configure(enabled, port),
  resetToken: async () => (await api()).ResetToken(),
}
