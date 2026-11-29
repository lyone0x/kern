import type { Activity, AgentState, AgentTask } from '../../platform/agentContract'

export const actionLabels: Record<string, string> = {
  'workspace info': '读取工作区', 'doc create': '新建文档', 'doc patch': '修改章节', 'doc frontmatter': '修改属性',
  'doc read': '读取文档', 'doc outline': '读取大纲', 'doc open': '定位文档', rollback: '撤回修改', search: '搜索', 'files list': '列出文档',
}
export const activityLabels: Record<string, string> = {
  staged: '待审阅', discarded: '已保留当前', merged: '已合入草稿', failed: '失败', cancelled: '已取消', prepared: '结果待核对', unknown: '结果待核对', interrupted: '已中断',
}
export const fileName = (value: string) => value.split(/[\\/]/).at(-1) || value
export const recordsForTask = (session: AgentState, taskId: string) => session.activities.filter(a => (a.taskId ?? '') === taskId)
export const callsForTask = (session: AgentState, taskId: string) => (session.calls ?? []).filter(a => (a.taskId ?? '') === taskId)
export function callLabel(call: Activity) {
  if (['doc create', 'doc patch', 'doc frontmatter', 'rollback'].includes(call.action)) return '正在写入'
  return call.action === 'search' || call.action === 'files list' ? '正在检索' : '正在读取'
}
export function taskStatus(session: AgentState, task?: AgentTask) {
  const id = task?.id ?? '', records = recordsForTask(session, id), calls = callsForTask(session, id)
  if (calls.length) return `${callLabel(calls[0])}${calls.length > 1 ? ` · ${calls.length} 项调用` : ''}`
  const pending = records.filter(a => a.status === 'staged').length
  const pause = session.paused ? '全部写入已暂停' : task?.paused ? '此任务写入已暂停' : ''
  if (pending) return `${task?.status === 'completed' ? '已结束 · ' : ''}${pending} 项待审阅${pause ? ` · ${pause}` : ''}`
  if (records.some(a => a.recoveryError)) return '建议恢复失败 · 待处理'
  if (task?.status === 'completed') return '已完成'
  if (pause) return pause
  if (task?.status === 'interrupted') return '已中断'
  if (records[0]?.status === 'failed') return '上次调用失败 · 等待下一步'
  if (records[0]?.status === 'cancelled') return '上次调用已取消 · 等待下一步'
  return task ? '等待下一步' : records.length ? '可查看操作记录' : '暂无操作'
}
