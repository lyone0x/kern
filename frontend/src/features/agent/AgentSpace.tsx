import { lazy, Suspense, useEffect, useState } from 'react'
import { FileText, Undo2 } from 'lucide-react'
import { useAgent, pathKey } from '../../app/agentState'
import { reportAgent, undoActivity } from '../../app/agentSync'
import { selectActivity, toggleSpace, useSelection, useSpace, useTaskRecords } from '../../app/agentSpace'
import { useAppStore } from '../../app/store'
import { platform } from '../../platform'
import { appError } from '../../platform/contract'
import type { Activity, Inspection } from '../../platform/agentContract'
import { actionLabels, activityLabels, callsForTask, callLabel, fileName, taskStatus } from './taskPresentation'
import { TaskControls } from './TaskControls'
import { RecoveryNotice } from './RecoveryNotice'
import { useTabStrip } from '../shell/useTabStrip'
import './space.css'

const Snapshot = lazy(() => import('./AgentSnapshot'))
function useTask() {
  const id = useSpace(s => s.taskId)
  return useAgent(s => s.session.tasks?.find(task => task.id === id))
}
function useFiles() {
  const rows = useTaskRecords(), seen = new Set<string>()
  return rows.filter(a => {
    const key = pathKey(a.path)
    if (!key || seen.has(key)) return false
    seen.add(key); return true
  }).reverse()
}
export function AgentTabs() {
  const files = useFiles(), selected = useSelection()
  const { ref, compact, style } = useTabStrip(files.length, selected?.path ?? null)
  return <div className={`tab-strip ${compact ? 'compact' : ''}`} ref={ref} style={style} role="tablist" aria-label="Agent 文档">{files.map(a => <div className={`tab ${pathKey(a.path) === pathKey(selected?.path ?? null) ? 'selected' : ''}`} key={a.path}>
    <button role="tab" title={a.path} aria-label={fileName(a.path)} aria-selected={pathKey(a.path) === pathKey(selected?.path ?? null)} onClick={() => selectActivity(a.id)}><FileText size={13} /><span>{fileName(a.path)}</span></button>
  </div>)}</div>
}
export function AgentFiles() {
  const files = useFiles(), active = useSelection(), open = useSpace(s => s.files), task = useTask()
  return <aside className={`inset-card file-tree ${open ? '' : 'pane-hidden'}`} aria-label="Agent 文件">
    <div className="panel-header"><strong className="agent-task-name" title={task?.name}>{task?.name ?? '未分组操作'}</strong></div>
    <div className="tree-content">{files.map(a => <button className={`file-row ${a.path === active?.path ? 'selected' : ''}`} key={a.path} title={a.path} onClick={() => selectActivity(a.id)}><FileText size={14} /><span>{fileName(a.path)}</span></button>)}{!files.length && <span className="empty-directory">尚无处理过的文档</span>}</div>
  </aside>
}
export function AgentFlow() {
  const session = useAgent(s => s.session), selected = useSelection(), records = useTaskRecords()
  const open = useSpace(s => s.flow), taskId = useSpace(s => s.taskId), calls = callsForTask(session, taskId)
  return <aside className={`inset-card outline-card ${open ? '' : 'pane-hidden'}`} aria-label="Agent 操作流">
    <div className="panel-header"><strong>操作流</strong></div>
    <div className="tree-content">
      {calls.map(a => <div className="file-row task-status" data-running-call={a.id} key={a.id}><span>{callLabel(a)} · {actionLabels[a.action] ?? '文档操作'}</span></div>)}
      {records.map(a => <div key={a.id} className="agent-row"><button data-activity={a.id} className={'file-row ' + (a.id === selected?.id ? 'selected' : '')} title={`${actionLabels[a.action] ?? a.action} · ${a.path} · ${a.time}${a.errorCode ? ` · ${a.errorCode}` : ''}`} onClick={() => selectActivity(a.id)}><span>{activityLabels[a.status] ?? actionLabels[a.action] ?? a.action} {fileName(a.path)}</span></button>{a.canRollback && <button className="icon-button" title="撤回这次操作" aria-label="撤回这次操作" onClick={() => void undoActivity(a.id)}><Undo2 size={13} /></button>}</div>)}
      {!records.length && !calls.length && <span className="empty-directory">暂无 Agent 操作</span>}
    </div>
  </aside>
}
export function AgentCanvas() {
  const activity = useSelection(), task = useTask(), session = useAgent(s => s.session)
  const [state, setState] = useState<{ id: string; view?: Inspection; error?: string }>({ id: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let stale = false
    if (activity?.path) void platform.agent!.inspect(activity.id).then(
      view => { if (!stale) setState({ id: activity.id, view }) },
      error => { if (!stale) setState({ id: activity.id, error: appError(error).message }) },
    )
    return () => { stale = true }
  }, [activity?.id, activity?.status, activity?.path])
  const take = async (a: Activity) => {
    setBusy(true)
    try {
      await platform.agent!.authorizeTakeover(a.id)
      await useAppStore.getState().openPath(a.path)
      const s = useAppStore.getState()
      if (s.activeId && pathKey(s.documents[s.activeId].path) === pathKey(a.path)) toggleSpace(false)
    } catch (error) { reportAgent(error) } finally { setBusy(false) }
  }
  return <main className="inset-card editor-card" aria-label="Agent 查看区" tabIndex={-1}>
    <div className="panel-header"><strong className="agent-task-name" title={task?.name}>{task?.name ?? '未分组操作'}</strong><div className="panel-actions">{activity?.path && <button className="small-button" disabled={busy} onClick={() => void take(activity)}>在编辑空间打开</button>}<TaskControls key={task?.id ?? ''} /></div></div>
    <RecoveryNotice />
    <div className="editor-banner task-status" data-task-status>{taskStatus(session, task)}</div>
    {activity?.path ? state.id !== activity.id ? <div className="pane-empty">正在读取版本…</div> : state.error ? <div className="editor-banner error" role="alert">{state.error}</div> : state.view ? <>
      <div className="editor-banner"><span>{activity.status === 'staged' ? 'Agent 建议 · 尚未写入磁盘' : '操作版本 · 只读'}</span>{activity.sectionId && <code>{activity.sectionId}</code>}</div>
      <Suspense fallback={<div className="editor-loading">正在显示版本…</div>}><Snapshot id={activity.id} view={state.view} /></Suspense>
    </> : null : <div className="pane-empty">{activity ? `${activityLabels[activity.status] ?? actionLabels[activity.action] ?? '操作记录'}。这次操作没有文档正文。` : '尚无操作。可继续在编辑空间写作。'}</div>}
  </main>
}
