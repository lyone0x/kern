import { useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { useAgent } from '../../app/agentState'
import { archiveTask, pauseAgent } from '../../app/agentSync'
import { toggleOverview, useSpace } from '../../app/agentSpace'
import { IconButton } from '../../ui/Button'
import { Popover } from '../../ui/Popover'

export function TaskControls() {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false)
  const id = useSpace(s => s.taskId), session = useAgent(s => s.session)
  const task = session.tasks?.find(t => t.id === id)
  const toggle = async (taskId?: string) => {
    setBusy(true)
    try { await pauseAgent(taskId) } finally { setBusy(false) }
  }
  return <>
    <IconButton label="任务写入控制" data-popover-anchor="task-controls" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)}><Ellipsis size={14} /></IconButton>
    <Popover open={open} onClose={() => setOpen(false)} label="任务写入控制" role="menu" anchor='[data-popover-anchor="task-controls"]' align="end">
      {task && <button className="popover-item" role="menuitem" disabled={busy} onClick={() => void toggle(task.id)}>{task.paused ? '恢复此任务写入' : '暂停此任务写入'}</button>}
      <button className="popover-item" role="menuitem" disabled={busy} onClick={() => void toggle()}>{session.paused ? '恢复全部写入' : '暂停全部写入'}</button>
      {task && <><div className="popover-separator" role="separator" /><button className="popover-item" role="menuitem" disabled={busy} onClick={() => {
        setBusy(true); void archiveTask(task.id, !task.archived).then(ok => { if (ok) { setOpen(false); toggleOverview(true) } }).finally(() => setBusy(false))
      }}>{task.archived ? '取消归档' : '归档任务'}</button></>}
    </Popover>
  </>
}
