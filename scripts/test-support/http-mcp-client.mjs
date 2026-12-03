import assert from 'node:assert/strict'
export async function httpMcpClient(url, token) {
  let serial = 0, session = ''
  const headers = () => ({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}`, 'MCP-Protocol-Version': '2025-11-25', ...(session ? { 'Mcp-Session-Id': session } : {}) })
  async function send(frame, signal) {
    const r = await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify({ jsonrpc: '2.0', ...frame }), signal })
    assert(r.ok, `MCP status ${r.status}: ${await r.clone().text()}`)
    if (r.headers.has('mcp-session-id')) session = r.headers.get('mcp-session-id')
    return r.status === 202 ? undefined : r.json()
  }
  const request = (method, params) => { const id = ++serial; return { id, promise: send({ id, method, params }) } }
  const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'kern-http-check', version: '1' } }).promise
  await send({ method: 'notifications/initialized' })
  return {
    request, send, init: init.result,
    async tool(name, args = {}, error) {
      const result = await request('tools/call', { name, arguments: args }).promise
      assert(!result.error, JSON.stringify(result))
      const value = result.result.structuredContent ?? JSON.parse(result.result.content[0].text)
      assert.equal(value.ok, !error, JSON.stringify(value))
      if (error) { assert.equal(value.error.code, error); return value.error }
      return value.data
    },
    async close() { const r = await fetch(url, { method: 'DELETE', headers: headers() }); assert([200, 204, 404].includes(r.status), `DELETE ${r.status}`) },
  }
}
