import { create } from 'zustand'
import { useMemo } from 'react'
import type { Activity } from '../platform/agentContract'
import { useAppStore } from './store'
import { useAgent } from './agentState'
import { platform } from '../platform'

export const useSpace = create<{ agent: boolean; overview: boolean; selected: string | null; taskId: string; selections: Record<string, string>; flow: boolean; files: boolean }>(() => ({ agent: false, overview: false, selected: null, taskId: '', selections: {}, flow: true, files: true }))

function captureFocus() {
  const element = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const selection = document.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
  const backwards = range && selection?.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset
  const scroll = [...document.querySelectorAll<HTMLElement>('.rich-scroller,.cm-scroller,.tree-content,.outline-list')].map(node => ({ node, top: node.scrollTop, left: node.scrollLeft }))
  return () => {
    if (!element?.isConnected) return
    element.focus({ preventScroll: true })
    // Native text inputs and both editor views keep their own selection. Restore
    // a surviving rich DOM range only when it still belongs to the focused view.
    if (range && element.classList.contains('ProseMirror') && element.contains(range.startContainer) && element.contains(range.endContainer)) {
      document.getSelection()?.setBaseAndExtent(
        backwards ? range.endContainer : range.startContainer, backwards ? range.endOffset : range.startOffset,
        backwards ? range.startContainer : range.endContainer, backwards ? range.startOffset : range.endOffset,
      )
    }
    for (const { node, top, left } of scroll) if (node.isConnected) { node.scrollTop = top; node.scrollLeft = left }
  }
}
let returnToEditor: (() => void) | undefined
let returnFromOverview: (() => void) | undefined
let navigation = 0
const ready = () => {
  const s = useAppStore.getState()
  return !!platform.agent && s.startup === 'ready' && !s.composing && !s.closeRequest && !s.closingWindow && !s.overlay
}

const mayRestoreFocus = () => ready() && !document.querySelector('[data-popover-surface], [role="dialog"]')

export function toggleOverview(open = !useSpace.getState().overview) {
  if (open === useSpace.getState().overview || (open && !ready())) return
  const revision = ++navigation
  if (open) { returnFromOverview = captureFocus(); useSpace.setState({ overview: true }) }
  else {
    useSpace.setState({ overview: false })
    const restore = returnFromOverview
    returnFromOverview = undefined
    requestAnimationFrame(() => { if (navigation === revision && mayRestoreFocus()) restore?.() })
  }
}

/** Explicit navigation only; incoming Agent activities never switch spaces. */
export function toggleSpace(enter = !useSpace.getState().agent) {
  const state = useSpace.getState()
  if (!platform.agent || (enter && !ready())) return
  if (enter === state.agent) { toggleOverview(false); return }
  if (enter) returnToEditor = state.overview ? returnFromOverview : captureFocus()
  const restore = returnToEditor, revision = ++navigation
  returnFromOverview = undefined
  if (!enter) returnToEditor = undefined
  useSpace.setState({ agent: enter, overview: false, ...(enter && window.innerWidth < 1024 ? { files: false, flow: false } : {}) })
  requestAnimationFrame(() => {
    if (navigation !== revision || !mayRestoreFocus()) return
    if (enter) document.querySelector<HTMLElement>('[aria-label="Agent 查看区"]')?.focus({ preventScroll: true })
    else restore?.()
  })
}
export function enterTask(taskId: string) {
  if (!ready()) return
  const state = useSpace.getState()
  if (state.agent && state.taskId !== taskId) {
    const revision = ++navigation
    returnFromOverview = undefined
    useSpace.setState({ taskId, selected: state.selections[taskId] ?? null, overview: false, ...(window.innerWidth < 1024 ? { files: false, flow: false } : {}) })
    requestAnimationFrame(() => {
      if (navigation === revision && mayRestoreFocus()) document.querySelector<HTMLElement>('[aria-label="Agent 查看区"]')?.focus({ preventScroll: true })
    })
  } else {
    useSpace.setState({ taskId, selected: state.selections[taskId] ?? null })
    toggleSpace(true)
  }
}
export function selectActivity(id: string) {
  useSpace.setState(s => ({ selected: id, selections: { ...s.selections, [s.taskId]: id }, ...(window.innerWidth < 1024 ? { flow: false, files: false } : {}) }))
}
export function followActivity(activity: Activity) {
  if (!activity.path || !['applied', 'observed', 'staged'].includes(activity.status)) return
  useSpace.setState(s => {
    const task = activity.taskId ?? ''
    // Keep a manually chosen history row and other task views steady. Explicit
    // doc open may locate a row only within the task already being observed.
    if (s.agent && (task !== s.taskId || (s.selected && activity.action !== 'doc open'))) return s
    return { selections: { ...s.selections, [task]: activity.id }, ...(task === s.taskId ? { selected: activity.id } : {}) }
  })
}
export function toggleAgentPane(side: 'left' | 'right') {
  const key = side === 'left' ? 'files' : 'flow', other = side === 'left' ? 'flow' : 'files'
  useSpace.setState(s => ({ [key]: !s[key], ...(window.innerWidth < 1024 && !s[key] ? { [other]: false } : {}) }))
}
export function useTaskRecords() {
  const records = useAgent(s => s.session.activities), taskId = useSpace(s => s.taskId)
  return useMemo(() => records.filter(a => (a.taskId ?? '') === taskId), [records, taskId])
}
export function useSelection() {
  const records = useTaskRecords(), id = useSpace(s => s.selected)
  return records.find(a => a.id === id) ?? records.find(a => a.path) ?? records[0]
}
