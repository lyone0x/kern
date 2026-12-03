// Real HTTP client for an isolated running desktop. Reconnect after a fixture restart.
import { connection } from './tool-request.mjs'
import { httpMcpClient } from './http-mcp-client.mjs'
export async function mcpClient(dir) {
  const { url, token } = connection(dir)
  return httpMcpClient(url, token)
}
