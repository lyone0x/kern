import { create } from 'zustand'
import { platform } from '../platform'
import { appError } from '../platform/contract'
import type { UpdateState } from '../platform/updateContract'
import { useAppStore } from './store'

export const useUpdate = create<{ state: UpdateState | null }>(() => ({ state: null }))
export function receiveUpdate(state: UpdateState) {
  useUpdate.setState(current => current.state && current.state.revision > state.revision ? current : { state })
}
export function startUpdateSync() {
  const api = platform.updates
  if (!api) return () => {}
  let disposed = false, off: (() => void) | undefined, revision = 0
  void api.listen(state => { revision++; if (!disposed) receiveUpdate(state) }).then(async stop => {
    if (disposed) { stop(); return }
    off = stop; const at = revision, state = await api.state()
    if (!disposed && revision === at) receiveUpdate(state)
  }).catch(error => useAppStore.getState().notify(appError(error).message))
  return () => { disposed = true; off?.() }
}
export async function updateAction(action: 'check' | 'download' | 'cancel' | 'reveal' | 'automatic') {
  const api = platform.updates
  if (!api) return
  try {
    if (action === 'automatic') { await api.automatic(!useUpdate.getState().state?.automatic); receiveUpdate(await api.state()) }
    else { const result = await api[action](); if (result) receiveUpdate(result) }
  } catch (error) { useAppStore.getState().notify(appError(error).message) }
}
export function downloadPercent(state: UpdateState) {
  return state.candidate?.size ? Math.max(0, Math.min(100, Math.floor(state.received / state.candidate.size * 100))) : 0
}
export function updateLabel(state: UpdateState) {
  if (state.status === 'checking') return '正在检查更新…'
  if (state.status === 'downloading') return `正在下载 ${downloadPercent(state)}%`
  if (state.status === 'ready') return `更新包已校验 · ${state.candidate?.version}`
  if (state.status === 'available') return `发现新版 ${state.candidate?.version}`
  if (state.status === 'current') return '已是最新稳定版'
  if (state.message) return state.message
  return '检查稳定版更新'
}
