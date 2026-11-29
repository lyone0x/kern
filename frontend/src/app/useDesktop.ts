import { useEffect } from 'react'
import { platform } from '../platform'
import { appError } from '../platform/contract'
import { sessionSnapshot, useAppStore } from './store'
import { startDocumentSync } from './documentSync'
import { startDesktopOpens } from './desktopOpens'
import { startAgentSync } from './agentSync'
import { startUpdateSync } from './updateState'

export function useDesktop() {
  useEffect(() => {
    if (platform.kind !== 'wails') return
    let disposed = false
    let offClose: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastSession = ''
    let lastConfig = ''
    const report = (error: unknown) => useAppStore.getState().notify(appError(error).message)
    void platform.onCloseRequested!(useAppStore.getState().requestCloseWindow).then(off => { if (disposed) off(); else offClose = off }).catch(report)
    const stopAgent = startAgentSync()
    const stopUpdates = startUpdateSync()
    const stopSync = startDocumentSync()
    const stopOpens = startDesktopOpens()
    void useAppStore.getState().initialize().catch(report)
    const offState = useAppStore.subscribe(state => {
      if (state.startup !== 'ready' || state.closingWindow) return
      const session = JSON.stringify(sessionSnapshot(state))
      if (session !== lastSession) {
        lastSession = session
        clearTimeout(timer)
        timer = setTimeout(() => { void platform.saveSession!(sessionSnapshot(useAppStore.getState())).catch(report) }, 1000)
      }
      if (state.config) {
        const config = { ...state.config, theme: state.theme, width: state.width }
        const serialized = JSON.stringify(config)
        if (serialized !== lastConfig) {
          const changed = lastConfig !== ''
          lastConfig = serialized
          if (changed) void platform.updateConfig!(config).catch(report)
        }
      }
    })
    return () => { disposed = true; offClose?.(); offState(); stopAgent(); stopUpdates(); stopSync(); stopOpens(); clearTimeout(timer) }
  }, [])
}
