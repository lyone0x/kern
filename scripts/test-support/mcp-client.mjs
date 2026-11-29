import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import assert from 'node:assert/strict'

export async function mcpClient(executable) {
  const child = spawn(executable, ['mcp'], { windowsHide: true, stdio: 'pipe' })
  const exited = once(child, 'close'), pending = new Map()
  let next = 0, stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line)
    assert.equal(message.jsonrpc, '2.0')
    if (message.id === undefined) return
    pending.get(message.id)?.(message); pending.delete(message.id)
  })
  const send = frame => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n')
  const request = (method, params) => {
    const id = ++next
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(`MCP ${method} timeout: ${stderr}`)), 19000)
      pending.set(id, value => { clearTimeout(timer); resolve(value) })
    })
    send({ id, method, params }); return { id, promise }
  }
  const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'task-verification', version: '1' } }).promise
  assert(init.result?.capabilities.tools, JSON.stringify(init))
  send({ method: 'notifications/initialized' })
  return {
    request, send, init: init.result,
    async tool(name, args = {}, error) {
      const result = await request('tools/call', { name, arguments: args }).promise
      assert(!result.error, JSON.stringify(result))
      const value = JSON.parse(result.result.content[0].text)
      assert.equal(value.ok, !error, JSON.stringify(value))
      if (error) { assert.equal(value.error.code, error); return value.error }
      return value.data
    },
    async close() {
      child.stdin.end()
      const timer = setTimeout(() => child.kill(), 3000)
      try { const [code] = await exited; assert.equal(code, 0, stderr) } finally { clearTimeout(timer) }
    },
  }
}
