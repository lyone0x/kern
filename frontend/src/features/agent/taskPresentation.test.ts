import { expect, it } from 'vitest'
import { taskStatus } from './taskPresentation'
import type { Activity, AgentState, AgentTask } from '../../platform/agentContract'
const task: AgentTask = { id: 'a', name: 'Review', status: 'waiting', created: '', updated: '' }
const activity: Activity = { id: 'call', taskId: 'a', path: '', action: 'doc read', time: '', status: 'running', version: '' }
const session: AgentState = { id: '', paused: false, activities: [], tasks: [task], calls: [] }
it('shows only calls belonging to the selected task and stops running at completion', () => {
  expect(taskStatus({ ...session, calls: [activity] }, task)).toBe('正在读取')
  expect(taskStatus({ ...session, calls: [{ ...activity, taskId: 'b' }] }, task)).toBe('等待下一步')
  expect(taskStatus({ ...session, activities: [{ ...activity, status: 'cancelled' }] }, task)).toBe('上次调用已取消 · 等待下一步')
})
it('keeps human review visible after an explicit task end', () => {
  expect(taskStatus({ ...session, activities: [{ ...activity, status: 'staged' }] }, { ...task, status: 'completed' })).toBe('已结束 · 1 项待审阅')
  expect(taskStatus(session, { ...task, status: 'completed' })).toBe('已完成')
  expect(taskStatus(session, { ...task, status: 'interrupted' })).toBe('已中断')
})
