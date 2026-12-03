import { useEffect, useState } from 'react'
import { platform } from '../../platform'
import { appError } from '../../platform/contract'
import type { MCPState } from '../../platform/mcpContract'
import { Popover } from '../../ui/Popover'

export function MCPControls() {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<MCPState>()
  const [port, setPort] = useState('27182')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const receive = (next: MCPState) => { setState(next); setPort(String(next.port)); setUrl(current => next.urls.includes(current) ? current : next.urls[0] ?? ''); setError(next.error) }
  useEffect(() => { if (open && platform.mcp) void platform.mcp.state().then(receive).catch(e => setError(appError(e).message)) }, [open])
  const action = async (operation: () => Promise<MCPState>) => {
    setBusy(true); setError(''); setMessage('')
    try { receive(await operation()) } catch (e) { setError(appError(e).message); if (platform.mcp) { const current = await platform.mcp.state().catch(() => undefined); if (current) setState(current) } }
    finally { setBusy(false) }
  }
  const copy = async () => {
    if (!state || !url) return
    try { await navigator.clipboard.writeText(JSON.stringify({ mcpServers: { kern: { url, headers: { Authorization: `Bearer ${state.token}` } } } }, null, 2)); setMessage('配置已复制') }
    catch { setError('无法写入剪贴板，请重试。') }
  }
  if (!platform.mcp) return null
  return <>
    <button className="small-button" data-popover-anchor="mcp" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(v => !v)}>Agent 接入</button>
    <Popover open={open} onClose={() => setOpen(false)} label="Agent 接入" anchor={'[data-popover-anchor="mcp"]'} align="end" className="mcp-settings">
      <label className="mcp-row"><span>开启 MCP</span><input type="checkbox" aria-label="开启 MCP" checked={!!state?.enabled} disabled={busy || !state} onChange={e => void action(() => platform.mcp!.configure(e.target.checked, e.target.checked ? Number(port) : state!.port))} /></label>
      <form className="mcp-row" onSubmit={e => { e.preventDefault(); void action(() => platform.mcp!.configure(state?.enabled ?? false, Number(port))) }}>
        <label htmlFor="mcp-port">端口</label><input id="mcp-port" type="number" min="1" max="65535" required value={port} onChange={e => setPort(e.target.value)} disabled={busy} /><button className="small-button" disabled={busy || !state}>应用</button>
      </form>
      {state?.enabled && !state.running && <p className="mcp-hint" role="status">服务尚未启动，请检查端口后重试。</p>}
      {state?.running && <>
        <label className="mcp-row" htmlFor="mcp-url">连接地址</label>
        <select id="mcp-url" aria-label="连接地址" value={url} onChange={e => setUrl(e.target.value)}>{state.urls.map(address => <option key={address} value={address}>{address}</option>)}</select>
        <p className="mcp-hint">本机使用 127.0.0.1；WSL 和虚拟机使用可达的 Windows 地址。</p>
        <button className="popover-item" disabled={busy || !url} onClick={() => void copy()}>复制 MCP 配置</button>
      </>}
      {state?.token && <button className="popover-item" disabled={busy} onClick={() => void action(async () => { const next = await platform.mcp!.resetToken(); setMessage('旧 Token 已失效，请重新复制配置'); return next })}>重置 Token</button>}
      {error && <p className="mcp-error" role="alert">{error}</p>}
      {message && <p className="mcp-hint" role="status">{message}</p>}
    </Popover>
  </>
}
