import { platform } from '../platform'
import { awaitingReview, useAgent } from './agentState'
import { appError, isInsideDirectory } from '../platform/contract'
import { isDirty, useAppStore } from './store'

const key = (path: string) => path.replaceAll('\\', '/').toLowerCase()

/** Coordinates asynchronous disk events and per-document autosave, without owning editor text. */
export function startDocumentSync() {
  let disposed = false
  let queued = false
  let tracked = ''
  let listening = false
  let tracking = Promise.resolve()
  const pending = new Set<string>()
  const timers = new Map<string, { fingerprint: string; timer: ReturnType<typeof setTimeout> }>()
  const offEvents: (() => void)[] = []
  const report = (error: unknown) => useAppStore.setState({ watchError: appError(error).message })
  const attach = (registration: Promise<() => void> | undefined) => {
    return registration?.then(off => { if (disposed) off(); else offEvents.push(off) }).catch(report)
  }
  const schedule = () => {
    if (queued || disposed) return
    queued = true
    void Promise.resolve().then(() => { queued = false; if (!disposed) reconcile() })
  }
  const cancel = (id: string) => { const timer = timers.get(id); if (timer) clearTimeout(timer.timer); timers.delete(id) }
  const reconcile = () => {
    const state = useAppStore.getState()
    if (state.startup !== 'ready' || !listening) return
    const paths = state.tabs.flatMap(id => state.documents[id]?.path ? [state.documents[id].path!] : [])
    for (const path of pending) if (!paths.some(value => key(value) === path)) pending.delete(path)
    const signature = JSON.stringify([paths, state.directories.map(root => root.path), state.watchRevision])
    if (signature !== tracked) {
      tracked = signature
      tracking = tracking.catch(() => {}).then(async () => {
        if (disposed || tracked !== signature) return
        await platform.trackOpenPaths?.(paths)
        if (!disposed && tracked === signature) useAppStore.setState({ watchError: null })
      }).catch(report)
    }
    for (const id of state.tabs) {
      const doc = state.documents[id]
      if (!doc.path || !pending.has(key(doc.path))) continue
      if (doc.saveState === 'saving' || doc.assetPending || state.fileOperation || state.closingWindow || state.composing) continue
      pending.delete(key(doc.path))
      cancel(id)
      void state.refreshDocument(id)
    }
    const latest = useAppStore.getState()
    for (const id of timers.keys()) if (!latest.tabs.includes(id)) cancel(id)
    for (const id of latest.tabs) {
      const doc = latest.documents[id]
      const blocked = !latest.config?.autoSave || !doc.path || !isDirty(doc) || doc.readOnly
        || doc.agentGuard || awaitingReview(doc.path) || doc.assetPending || doc.saveState !== 'idle' || doc.externalContent !== undefined || doc.externalChecking || doc.externalDeleted || doc.externalError
        || latest.closingWindow || latest.closeRequest === id || latest.composing
        || (latest.fileOperation && isInsideDirectory(doc.path, latest.fileOperation))
      if (blocked) { cancel(id); continue }
      const delay = latest.config?.autoSaveDelay ?? 1500
      const fingerprint = `${doc.path}:${doc.revision}:${doc.version}:${delay}`
      if (timers.get(id)?.fingerprint === fingerprint) continue
      cancel(id)
      timers.set(id, { fingerprint, timer: setTimeout(() => {
        timers.delete(id)
        if (!disposed) void useAppStore.getState().saveDocument(id, false, true)
      }, delay) })
    }
  }
  const registrations = [
    attach(platform.onExternalChange?.(change => { pending.add(key(change.path)); schedule() })),
    attach(platform.onTreeChange?.(change => useAppStore.setState(state => ({ treeChanges: { ...state.treeChanges,
      ...Object.fromEntries(change.changedDirs.map(path => [path, (state.treeChanges[path] ?? 0) + 1])) } })))),
    attach(platform.onWatchError?.(message => useAppStore.setState({ watchError: message }))),
  ]
  void Promise.all(registrations).then(() => { listening = true; schedule() })
  const offAgent = useAgent.subscribe(schedule)
  const unsubscribe = useAppStore.subscribe(schedule)
  schedule()
  return () => { disposed = true; offAgent(); unsubscribe(); for (const off of offEvents) off(); for (const id of timers.keys()) cancel(id) }
}
