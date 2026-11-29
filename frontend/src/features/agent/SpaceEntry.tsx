import { useEffect, useState } from 'react'
import { Grid2X2 } from 'lucide-react'
import { useAgent } from '../../app/agentState'
import { toggleOverview, useSpace } from '../../app/agentSpace'
import { IconButton } from '../../ui/Button'
import { actionLabels, activityLabels, callLabel } from './taskPresentation'

export function SpaceEntry() {
  const overview = useSpace(s => s.overview), session = useAgent(s => s.session), last = useAgent(s => s.lastActivity)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!last) return
    setNow(Date.now())
    const timer = setTimeout(() => setNow(Date.now()), 2400)
    return () => clearTimeout(timer)
  }, [last])
  const calls = session.calls ?? []
  const pending = session.activities.filter(a => a.status === 'staged').length
  // The ring exists only during live calls. A short finished call leaves a brief
  // static result indicator, never an invented minimum running duration.
  const recent = !!last && now - last.received < 2300
  const outcome = last && `${activityLabels[last.record.status] ?? '刚完成'} · ${actionLabels[last.record.action] ?? '文档操作'}`
  const status = calls.length ? `${callLabel(calls[0])} · ${calls.length} 项调用` : recent && last?.record.status !== 'running' ? outcome : pending ? `${pending} 项待审阅` : session.paused ? '写入已暂停' : ''
  return <IconButton label="空间总览 (Ctrl+Shift+A)" title={`空间总览 (Ctrl+Shift+A)${status ? ` · ${status}` : ''}`} className={`space-entry${calls.length ? ' is-running' : ''}`} active={overview} aria-expanded={overview} aria-controls="space-overview" onMouseDown={event => event.preventDefault()} onClick={() => toggleOverview()}>
    <Grid2X2 size={16} />
    {calls.length > 0 ? <span className="space-entry-count" aria-label={`${calls.length} 项调用正在执行`}>{calls.length}</span> : (recent || pending > 0) && <i className="space-entry-dot" aria-label={status || '新活动'} />}
    <span className="sr-only" aria-live="polite" aria-atomic="true">{status}</span>
  </IconButton>
}
