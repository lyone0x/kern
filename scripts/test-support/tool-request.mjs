// Test adapter for legacy argument-vector assertions; every call uses real HTTP MCP.
// This is not shipped and offers no offline filesystem access.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { httpMcpClient } from './http-mcp-client.mjs'
export function connection(dir) {
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'data/config.json'))).mcpHttp
  return { url: `http://127.0.0.1:${c.port}/mcp`, token: c.token }
}
export function toolArguments(argv) {
  const parts = [...argv], command = parts.shift()
  const key = command === 'search' ? command : `${command} ${parts.shift()}`
  const names = { 'workspace info': 'workspace_info', 'files list': 'list_files', search: 'search', 'doc outline': 'doc_outline', 'doc read': 'doc_read', 'doc create': 'doc_create', 'doc patch': 'doc_patch_section', 'doc frontmatter': 'doc_update_frontmatter', 'doc open': 'doc_open_in_ui', 'task create': 'task_create', 'task rename': 'task_rename', 'task end': 'task_end', 'task list': 'task_list' }
  const args = {}
  for (let i = 0; i < parts.length; i++) {
    const [flag, inline] = parts[i].split(/=(.*)/s)
    if (flag === '--json') continue
    const key = flag.replace(/^--/, '').replaceAll('-', '_')
    const value = inline ?? (parts[i + 1]?.startsWith('--') || i + 1 === parts.length ? 'true' : parts[++i])
    args[key] = ['depth', 'limit', 'line_start', 'line_end', 'offset', 'max_bytes'].includes(key) ? Number(value) : ['set', 'unset', 'frontmatter', 'overwrite'].includes(key) ? JSON.parse(value) : value
  }
  // The old test convenience allowed omitted initial text.
  if (key === 'doc create') args.content ??= ''
  return { name: names[key], args }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { dir, argv } = JSON.parse(process.argv[2]), { url, token } = connection(dir)
    const client = await httpMcpClient(url, token)
    try {
      const { name, args } = toolArguments(argv)
      const response = await client.request('tools/call', { name, arguments: args }).promise
      if (response.error) throw Error(JSON.stringify(response.error))
      const envelope = response.result.structuredContent ?? JSON.parse(response.result.content[0].text)
      if (envelope.ok && name === 'list_files') envelope.data = envelope.data.items
      if (envelope.ok && name === 'search' && !args.mode) envelope.data = envelope.data.matches
      process.stdout.write(JSON.stringify(envelope))
    } finally { await client.close() }
  } catch (e) { console.error(e.message); process.exitCode = 2 }
}
