import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, X } from 'lucide-react'
import { useAppStore } from '../../app/store'
import type { EditorHandle } from '../../editor/contract'
import { IconButton } from '../../ui/Button'

export function FindBar({ editor }: { editor: EditorHandle | null }) {
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const close = useAppStore(s => s.setFindOpen)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { setCount(editor?.find(query, caseSensitive) ?? null) }, [query, caseSensitive, editor])
  return <div className="find-bar" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(false); editor?.focus() } }}>
    <div className="find-row">
      <IconButton label={expanded ? '收起替换' : '展开替换'} onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</IconButton>
      <input ref={input} aria-label="在文档中查找" placeholder="查找…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setCount(editor?.find(query, caseSensitive, e.shiftKey) ?? 0) } }} />
      <label title="区分大小写"><input type="checkbox" checked={caseSensitive} onChange={e => setCaseSensitive(e.target.checked)} />Aa</label>
      <span>{query ? count ? `${count} 处` : '无结果' : ''}</span>
      <IconButton label="上一处" onClick={() => setCount(editor?.find(query, caseSensitive, true) ?? 0)}><ArrowUp size={13} /></IconButton>
      <IconButton label="下一处" onClick={() => setCount(editor?.find(query, caseSensitive) ?? 0)}><ArrowDown size={13} /></IconButton>
      <IconButton label="关闭查找" onClick={() => { close(false); editor?.focus() }}><X size={13} /></IconButton>
    </div>
    {expanded && <div className="find-row"><span /><input aria-label="替换为" placeholder="替换为…" value={replacement} onChange={e => setReplacement(e.target.value)} /><button className="small-button" disabled={!query} onClick={() => { editor?.replace(query, replacement, caseSensitive, false); setCount(editor?.find(query, caseSensitive) ?? 0) }}>替换</button><button className="small-button" disabled={!query} onClick={() => { editor?.replace(query, replacement, caseSensitive, true); setCount(editor?.find(query, caseSensitive) ?? 0) }}>全部替换</button></div>}
  </div>
}
