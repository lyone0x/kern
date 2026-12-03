import { useEffect, useRef, useState } from 'react'
import { FileText, Layers2, PenLine, X } from 'lucide-react'
import { isDirty, useAppStore } from '../../app/store'
import { useAgent } from '../../app/agentState'
import { enterTask, toggleOverview, toggleSpace, useSpace } from '../../app/agentSpace'
import { IconButton } from '../../ui/Button'
import { actionLabels, activityLabels, fileName, recordsForTask, taskStatus } from './taskPresentation'
import type { AgentState, AgentTask } from '../../platform/agentContract'
import { RecoveryNotice } from './RecoveryNotice'
import { MCPControls } from './MCPControls'
import './space.css'

function TaskCard({ task, session, current }: { task?: AgentTask; session: AgentState; current: boolean }) {
  const id = task?.id ?? '', records = recordsForTask(session, id), latest = records.find(a => a.path)
  const files = new Set(records.map(a => a.path).filter(Boolean))
  const name = task?.name ?? '未分组操作'
  return <button type="button" className="space-card" data-space-card={id || 'agent'} aria-label={`进入 ${name}`} aria-current={current} onClick={() => enterTask(id)}>
    <span className="space-preview" aria-hidden="true">
      <span className="space-preview-bar"><Layers2 size={13} /><span title={latest?.path}>{latest ? fileName(latest.path) : 'Agent 操作'}</span></span>
      <span className="space-preview-body">{records.slice(0, 5).map(a => <span className="space-preview-activity" key={a.id}>{activityLabels[a.status] ?? actionLabels[a.action] ?? '文档操作'}{a.path && <small>{fileName(a.path)}</small>}</span>)}{!records.length && '暂无操作记录'}</span>
    </span>
    <span className="space-card-name"><Layers2 size={15} /><strong title={name}>{name}</strong>{current && <span>当前</span>}</span>
    <span className="space-card-status">{task?.archived ? '已归档 · ' : ''}{taskStatus(session, task)}{files.size > 0 && ` · ${files.size} 篇文档`}</span>
  </button>
}
export function SpaceOverview() {
  const root = useRef<HTMLElement>(null)
  const [history, setHistory] = useState(false)
  const agent = useSpace(s => s.agent), taskId = useSpace(s => s.taskId)
  const doc = useAppStore(s => s.activeId ? s.documents[s.activeId] : undefined)
  const tabs = useAppStore(s => s.tabs.length)
  const session = useAgent(s => s.session)
  useEffect(() => { root.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true }) }, [])
  return <section id="space-overview" className="space-overview inset-card" aria-label="空间总览" ref={root}>
    <div className="panel-header"><strong>{history ? '任务历史' : '空间总览'}</strong><div className="panel-actions"><MCPControls /><button className="small-button" aria-pressed={history} onClick={() => setHistory(v => !v)}>{history ? '返回总览' : '任务历史'}</button><IconButton label="返回当前空间" onClick={() => toggleOverview(false)}><X size={14} /></IconButton></div></div>
    <RecoveryNotice />
    <div className="space-grid" onKeyDown={event => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-space-card]')]
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (at + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
      event.preventDefault(); buttons[next]?.focus()
    }}>
      <button type="button" className="space-card" data-space-card="editor" aria-label="进入编辑空间" aria-current={!agent} onClick={() => toggleSpace(false)}>
        <span className="space-preview" aria-hidden="true">
          <span className="space-preview-bar"><FileText size={13} /><span title={doc?.name}>{doc?.name ?? '未打开文档'}</span></span>
          <span className="space-preview-body">{doc?.content.slice(0, 600) || '新建或打开 Markdown 文档，继续写作。'}</span>
        </span>
        <span className="space-card-name"><PenLine size={15} /><strong>编辑空间</strong>{!agent && <span>当前</span>}</span>
        <span className="space-card-status">{tabs ? `${tabs} 篇已打开` : '尚无文档'}{doc && isDirty(doc) ? ' · 有未保存内容' : ''}</span>
      </button>
      {(session.tasks ?? []).filter(task => history || !task.archived).map(task => <TaskCard key={task.id} task={task} session={session} current={agent && taskId === task.id} />)}
      <TaskCard session={session} current={agent && !taskId} />
    </div>
  </section>
}
