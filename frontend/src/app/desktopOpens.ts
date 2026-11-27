import { platform } from '../platform'
import { toggleSpace } from './agentSpace'
import { appError } from '../platform/contract'
import { useAppStore } from './store'

/** Events can arrive before WebView listeners or session restore. Drain one
 * acknowledged batch at a time, through the same path as the file picker. */
export function startDesktopOpens() {
  let disposed = false, listening = false, running = false, notified = true, ack = 0
  let offEvent: (() => void) | undefined
  const ready = () => {
    const state = useAppStore.getState()
    return !disposed && listening && state.startup === 'ready' && !state.closingWindow && !state.closeRequest && !state.fileOperation
  }
  const report = (error: unknown) => useAppStore.getState().notify(appError(error).message)
  const drain = async () => {
    if (running || disposed || !listening) return
    running = true
    try {
      // A human launch can raise the window even during restore/a close dialog.
      // Do not switch away from the dialog or consume its pending files yet.
      while (notified && !disposed) {
        notified = false
        const batch = await platform.nextOpenFiles!(ack)
        ack = 0
        if (!batch.id || !ready()) continue
        toggleSpace(false)
        for (const path of batch.paths) {
          if (!ready()) break // replay the unacknowledged batch after the dialog/reload
          await useAppStore.getState().openPath(path, batch.line || undefined)
        }
        if (ready()) ack = batch.id
        notified = true
      }
    } catch (error) { if (!disposed) report(error) }
    finally { running = false }
  }
  const wake = () => { notified = true; void drain() }
  const offState = useAppStore.subscribe((now, prev) => {
    if (now.startup !== prev.startup || now.closingWindow !== prev.closingWindow || now.closeRequest !== prev.closeRequest || now.fileOperation !== prev.fileOperation) wake()
  })
  void platform.onOpenFiles!(wake).then(off => {
    if (disposed) { off(); return }
    offEvent = off; listening = true; wake()
  }).catch(report)
  return () => { disposed = true; offState(); offEvent?.() }
}
