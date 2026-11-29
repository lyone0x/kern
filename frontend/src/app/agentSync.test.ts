import { beforeEach, expect, it, vi } from 'vitest'
import type { Activity } from '../platform/agentContract'
const api = vi.hoisted(() => ({ merge: vi.fn(), finish: vi.fn(), state: vi.fn() }))
vi.mock('../platform', () => ({ platform: { kind: 'wails', agent: api } }))
import { reviewPatch } from './agentSync'
import { useAgent } from './agentState'
import { useAppStore } from './store'

const activity: Activity = { id: 'patch-a', taskId: 'task-a', time: '', action: 'doc patch', path: 'C:/Notes/a.md', version: 'proposal', status: 'staged' }
beforeEach(() => {
  vi.resetAllMocks()
  useAgent.setState({ reviewing: false, error: '', session: { id: '', paused: false, activities: [activity] } })
  useAppStore.setState({ documents: { a: { id: 'a', path: activity.path, name: 'a.md', content: 'human draft', savedContent: 'base', sizeBytes: 4, modTime: 1, forceCM6: false, version: 'base-v', revision: 1, reloadVersion: 0, mode: 'source', saveState: 'idle' } }, tabs: ['a'], activeId: 'a', composing: false, closingWindow: false, fileOperation: null, toast: null })
  api.finish.mockResolvedValue(undefined)
  api.state.mockResolvedValue({ id: '', paused: false, activities: [] })
})
it.each(['typing', 'mode', 'external'] as const)('retains a task proposal and current text when %s changes during review', async change => {
  let finish!: (text: string) => void
  api.merge.mockImplementation(() => new Promise<string>(resolve => { finish = resolve }))
  const reviewing = reviewPatch(activity, true)
  if (change === 'typing') useAppStore.getState().editDocument('a', 'human draft plus late input')
  if (change === 'mode') useAppStore.getState().toggleMode()
  if (change === 'external') useAppStore.setState(s => ({ documents: { ...s.documents, a: { ...s.documents.a, externalContent: 'external change', externalVersion: 'v2' } } }))
  const before = useAppStore.getState().documents.a
  finish('old merged result'); await reviewing
  expect(useAppStore.getState().documents.a).toBe(before)
  expect(api.finish).not.toHaveBeenCalled()
  expect(useAgent.getState().session.activities).toEqual([activity])
  expect(useAgent.getState().reviewing).toBe(false)
})
it('blocks saving until the review decision is durable', async () => {
  api.merge.mockResolvedValue('human draft plus agent')
  let finish!: () => void
  api.finish.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
  const reviewing = reviewPatch(activity, true)
  await vi.waitFor(() => expect(api.finish).toHaveBeenCalled())
  expect(useAgent.getState().reviewing).toBe(true)
  expect(await useAppStore.getState().saveDocument('a')).toBe(false)
  expect(useAppStore.getState().documents.a.savedContent).toBe('base')
  finish(); await reviewing
  expect(useAgent.getState().reviewing).toBe(false)
})
it('applies an accepted task proposal only to the draft and retains a conflicting one', async () => {
  api.merge.mockResolvedValue('human draft plus agent')
  await reviewPatch(activity, true)
  expect(useAppStore.getState().documents.a).toMatchObject({ content: 'human draft plus agent', savedContent: 'base' })
  expect(api.finish).toHaveBeenCalledWith('patch-a', true)
  const another = { ...activity, id: 'patch-b', taskId: 'task-b' }
  useAgent.setState({ session: { id: '', paused: false, activities: [another] } })
  api.finish.mockClear(); api.merge.mockRejectedValue({ code: 'MERGE_CONFLICT', message: '双方内容保留' })
  await reviewPatch(another, true)
  expect(useAppStore.getState().documents.a.content).toBe('human draft plus agent')
  expect(useAgent.getState().session.activities).toEqual([another])
  expect(api.finish).not.toHaveBeenCalled()
})
