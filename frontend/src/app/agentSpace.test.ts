// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../platform', () => ({ platform: { kind: 'wails', agent: {} } }))
import { useAppStore } from './store'
import { toggleOverview, toggleSpace, useSpace, followActivity, enterTask } from './agentSpace'
import { useAgent } from './agentState'
import type { Activity } from '../platform/agentContract'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(callback, 0))
  useAppStore.setState({ startup: 'ready', composing: false, closeRequest: null, closingWindow: false, overlay: null })
  useSpace.setState({ agent: false, overview: false, taskId: '', selections: {}, selected: null })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren() })

describe('space navigation', () => {
  it('does not steal focus from a menu opened immediately after selecting a task', () => {
    useSpace.setState({ agent: true, taskId: 'a' })
    const canvas = document.createElement('main'); canvas.setAttribute('aria-label', 'Agent 查看区'); canvas.tabIndex = -1; document.body.append(canvas)
    enterTask('b')
    const popover = document.createElement('div'); popover.dataset.popoverSurface = ''
    const item = document.createElement('button'); popover.append(item); document.body.append(popover); item.focus()
    vi.runAllTimers()
    expect(document.activeElement).toBe(item)
  })
  it('focuses the new task view instead of restoring a detached previous snapshot', () => {
    useSpace.setState({ agent: true, taskId: 'a' })
    const old = document.createElement('textarea'); document.body.append(old); old.focus()
    toggleOverview(); old.remove()
    const canvas = document.createElement('main'); canvas.setAttribute('aria-label', 'Agent 查看区'); canvas.tabIndex = -1; document.body.append(canvas)
    enterTask('b'); vi.runAllTimers()
    expect(document.activeElement).toBe(canvas)
    expect(useSpace.getState()).toMatchObject({ taskId: 'b', overview: false })
  })
  it('never switches tasks or displaces a selected history item on another task activity', () => {
    const activity: Activity = { id: 'a1', taskId: 'a', action: 'doc read', path: 'C:/a.md', time: '', status: 'observed', version: '1' }
    useAgent.setState({ session: { id: '', paused: false, activities: [activity] } })
    followActivity(activity)
    expect(useSpace.getState().agent).toBe(false)
    enterTask('a'); vi.runAllTimers()
    followActivity({ ...activity, id: 'b1', taskId: 'b' })
    expect(useSpace.getState()).toMatchObject({ agent: true, taskId: 'a', selected: 'a1' })
    followActivity({ ...activity, id: 'a2' })
    expect(useSpace.getState().selected).toBe('a1')
    followActivity({ ...activity, id: 'a3', action: 'doc open' })
    expect(useSpace.getState().selected).toBe('a3')
  })
  it('opens and dismisses overview without switching the current space', () => {
    const input = document.createElement('textarea'); document.body.append(input); input.focus(); input.value = 'private draft'; input.setSelectionRange(2, 7)
    toggleOverview(); expect(useSpace.getState().overview).toBe(true); expect(useSpace.getState().agent).toBe(false)
    const card = document.createElement('button'); document.body.append(card); card.focus()
    toggleOverview(false); vi.runAllTimers()
    expect(document.activeElement).toBe(input); expect(input.selectionStart).toBe(2); expect(input.value).toBe('private draft')
  })
  it('keeps the editing focus across overview and an explicit Agent visit', () => {
    const input = document.createElement('textarea'); document.body.append(input); input.focus()
    toggleOverview(); const card = document.createElement('button'); document.body.append(card); card.focus()
    toggleSpace(true); vi.runAllTimers(); expect(useSpace.getState()).toMatchObject({ agent: true, overview: false })
    toggleOverview(); toggleSpace(false); vi.runAllTimers()
    expect(document.activeElement).toBe(input); expect(useSpace.getState()).toMatchObject({ agent: false, overview: false })
  })
  it('preserves the direction of a backwards rich selection', () => {
    const editor = document.createElement('div'); editor.className = 'ProseMirror'; editor.tabIndex = 0; editor.textContent = 'original words'
    document.body.append(editor); editor.focus(); const text = editor.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 10, text, 2)
    toggleOverview(); const card = document.createElement('button'); document.body.append(card); card.focus()
    document.getSelection()!.removeAllRanges()
    toggleOverview(false); vi.runAllTimers()
    expect(document.getSelection()!.anchorOffset).toBe(10); expect(document.getSelection()!.focusOffset).toBe(2)
  })
  it('does not restore obsolete focus after another navigation or close decision', () => {
    const editor = document.createElement('textarea'), agent = document.createElement('main')
    agent.setAttribute('aria-label', 'Agent 查看区'); agent.tabIndex = -1
    document.body.append(editor, agent); editor.focus()
    toggleOverview(); toggleOverview(false); toggleSpace(true); vi.runAllTimers()
    expect(document.activeElement).toBe(agent)
    toggleOverview(); toggleOverview(false); useAppStore.setState({ closingWindow: true }); editor.focus(); vi.runAllTimers()
    expect(document.activeElement).toBe(editor)
  })
  it('does not open during composition or a close decision', () => {
    useAppStore.setState({ composing: true }); toggleOverview(); expect(useSpace.getState().overview).toBe(false)
    useAppStore.setState({ composing: false, closingWindow: true }); toggleOverview(); expect(useSpace.getState().overview).toBe(false)
  })
})
