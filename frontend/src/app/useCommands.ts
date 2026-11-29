import { useEffect } from 'react'
import { isDirty, useAppStore } from './store'
import { useSpace,toggleOverview,toggleAgentPane } from './agentSpace'
import { platform } from '../platform'

export function useCommands() {
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      const s = useAppStore.getState()
      if (s.composing || event.keyCode === 229 || s.closeRequest || s.closingWindow || s.startup !== 'ready' || event.repeat) return
      const inPopover = s.overlay || (event.target instanceof Element && event.target.closest('[role="menu"], [role="dialog"]'))
      if (!inPopover && useSpace.getState().overview && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); toggleOverview(false); return }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const run = (command: () => void) => { event.preventDefault(); event.stopPropagation(); command() }
      if (import.meta.env.DEV && platform.kind === 'browser-preview' && event.ctrlKey && event.shiftKey && key === 'd' && (!s.overlay || s.overlay === 'preview')) {
        run(() => s.openOverlay(s.overlay === 'preview' ? null : 'preview'))
        return
      }
      if (inPopover) return
      if(platform.agent && key==='a' && event.shiftKey){run(()=>toggleOverview());return}
      if (useSpace.getState().overview) { run(() => {}); return }
      if (useSpace.getState().agent) {
        if (key === 'o' && event.shiftKey) run(() => toggleAgentPane('right'))
        else if (event.code === 'Backslash') run(() => toggleAgentPane('left'))
        else if (['s','w','n','o','p','f','/','tab'].includes(key)) run(() => {})
        return
      }
      if (key === 'n') run(s.newDocument)
      else if (key === 'o' && event.shiftKey) run(() => s.togglePane('right'))
      else if (key === 'o') run(() => s.openOverlay('open'))
      else if (key === 'p') run(() => s.openOverlay('quick'))
      else if (key === 'f' && event.shiftKey) run(() => s.openOverlay('search'))
      else if (key === 'f') run(() => s.setFindOpen(true))
      else if (key === 's') run(() => { if (s.activeId) void s.saveDocument(s.activeId, event.shiftKey) })
      else if (key === 'w') run(() => { if (s.activeId) s.requestClose(s.activeId) })
      else if (key === '/' || event.code === 'Slash') run(s.toggleMode)
      else if (key === '\\') run(() => s.togglePane('left'))
      else if (key === 'tab' && s.tabs.length) run(() => {
        const current = s.activeId ? s.tabs.indexOf(s.activeId) : 0
        s.openDocument(s.tabs[(current + (event.shiftKey ? -1 : 1) + s.tabs.length) % s.tabs.length])
      })
    }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (platform.kind === 'wails') return
      const s = useAppStore.getState()
      if (s.tabs.some(id => isDirty(s.documents[id]) || s.documents[id].saveState === 'saving')) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    const layout = () => {
      const s = useAppStore.getState()
      if (window.innerWidth < 1024 && s.leftOpen && s.rightOpen) useAppStore.setState({ rightOpen: false })
    }
    // Reserve application commands before editor keymaps (CM6 binds Ctrl+/ to comments).
    window.addEventListener('keydown', handle, true)
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('resize', layout)
    return () => {
      window.removeEventListener('keydown', handle, true)
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('resize', layout)
    }
  }, [])
}
