import { FileText, ExternalLink, PanelLeft, PanelRight, Plus, Sun, Moon, Minus, Square, X } from 'lucide-react'
import { useState } from 'react'
import { isDirty, useAppStore } from '../../app/store'
import { isInsideDirectory } from '../../platform/contract'
import { IconButton } from '../../ui/Button'
import { platform } from '../../platform'
import { appError } from '../../platform/contract'
import { AgentTabs } from '../agent/AgentSpace'
import { useSpace,toggleAgentPane } from '../../app/agentSpace'
import { TabMenu } from './TabMenu'
import { SpaceEntry } from '../agent/SpaceEntry'
import { useTabStrip } from './useTabStrip'

export function TitleBar() {
  const s = useAppStore()
  const observing=useSpace(s=>s.agent)
  const overview=useSpace(s=>s.overview)
  const doc = s.activeId ? s.documents[s.activeId] : null
  const { ref: strip, compact, style: stripStyle } = useTabStrip(s.tabs.length, s.activeId, !observing)
  const [tabMenu, setTabMenu] = useState<{ id: string; point?: { x: number; y: number } } | null>(null)
  const native = platform.kind === 'wails'
  const runWindow = (operation?: () => Promise<void>) => { if (operation) void operation().catch(error => s.notify(appError(error).message)) }
  return <><header className="titlebar" onDoubleClick={event => {
    if (native && event.target instanceof HTMLElement && !event.target.closest('button, input, [role="tab"]')) runWindow(() => platform.toggleMaximize!())
  }}>
    <div className="titlebar-leading" inert={overview}>
      <IconButton label="关于 Kern" data-popover-anchor="about" aria-haspopup="dialog" aria-expanded={s.overlay === 'about'} onClick={() => s.openOverlay(s.overlay === 'about' ? null : 'about')}><img src={`${import.meta.env.BASE_URL}icons/kern-small.svg`} width="18" height="18" alt="" /></IconButton>
      <IconButton label="折叠 / 展开文件树 (Ctrl+\)" data-popover-anchor="workspace" active={observing?useSpace.getState().files:s.leftOpen} onClick={() => observing?toggleAgentPane('left'):s.togglePane('left')}><PanelLeft size={16} /></IconButton>
      <span className="divider" />
      {observing ? <AgentTabs/> : <div className={`tab-strip editable-tabs ${compact ? 'compact' : ''}`} style={stripStyle} ref={strip} role="tablist" aria-label="打开的文档">
        {s.tabs.map(id => {
          const tab = s.documents[id]
          const active = id === s.activeId
          const detached = tab.path && !s.directories.some(d => isInsideDirectory(tab.path, d.path))
          const FileIcon = detached ? ExternalLink : FileText
          return <div className={`tab ${active ? 'selected' : ''}`} key={id} data-tab-id={id} onContextMenu={event => {
            if (native) { event.preventDefault(); setTabMenu({ id, point: { x: event.clientX, y: event.clientY } }) }
          }} onMouseDown={event => { if (event.button === 1) event.preventDefault() }} onAuxClick={event => { if (event.button === 1) { event.preventDefault(); s.requestClose(id) } }}>
            <button type="button" role="tab" aria-selected={active} tabIndex={active ? 0 : -1} aria-label={tab.name} title={tab.path ?? `${tab.name} · 尚未选择保存位置`} onClick={() => s.openDocument(id)} onKeyDown={e => {
              if (native && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) { e.preventDefault(); setTabMenu({ id }) }
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault()
                const index = s.tabs.indexOf(id)
                s.openDocument(s.tabs[(index + (e.key === 'ArrowRight' ? 1 : -1) + s.tabs.length) % s.tabs.length])
                requestAnimationFrame(() => (strip.current?.querySelector('[aria-selected="true"]') as HTMLElement)?.focus())
              }
            }}><FileIcon size={13} /><span>{tab.name}</span>{isDirty(tab) && <i className="dirty-dot" aria-label="未保存" />}</button>
            <button type="button" className="tab-close" aria-label={`关闭 ${tab.name}`} title="关闭标签" onClick={() => s.requestClose(id)}><X size={12} /></button>
          </div>
        })}
      </div>}
      <IconButton disabled={observing} label="新建文档 (Ctrl+N)" onClick={s.newDocument}><Plus size={15} /></IconButton>
      <div className="window-drag-space" />
    </div>
    <div className="titlebar-actions">
      <button className="mode-button" data-popover-anchor="mode" disabled={!doc||observing||overview} onClick={s.toggleMode} title="切换预览 / 源码 (Ctrl+/)"><span>{observing?'只读':doc?.mode === 'source' ? '源码' : '预览'}</span><kbd>Ctrl+/</kbd></button>
      <IconButton label="折叠 / 展开大纲 (Ctrl+Shift+O)" disabled={overview} active={observing?useSpace.getState().flow:s.rightOpen} onClick={() => observing?toggleAgentPane('right'):s.togglePane('right')}><PanelRight size={16} /></IconButton>
      <IconButton label={s.theme === 'light' ? '切换深色' : '切换浅色'} onClick={() => s.setTheme(s.theme === 'light' ? 'dark' : 'light')}>{s.theme === 'light' ? <Sun size={16} /> : <Moon size={16} />}</IconButton>
      {native && <SpaceEntry />}
      <div className="window-controls" aria-label="窗口控制">
        <IconButton label={native ? '最小化' : '最小化（桌面版可用）'} disabled={!native} onClick={() => runWindow(() => platform.minimize!())}><Minus size={12} /></IconButton>
        <IconButton label={native ? '最大化 / 还原' : '最大化（桌面版可用）'} disabled={!native} onClick={() => runWindow(() => platform.toggleMaximize!())}><Square size={10} /></IconButton>
        <IconButton label={native ? '关闭窗口' : '关闭窗口（桌面版可用）'} disabled={!native} className="window-close" onClick={s.requestCloseWindow}><X size={14} /></IconButton>
      </div>
    </div>
  </header>{native && <TabMenu target={tabMenu} onClose={() => setTabMenu(null)} />}</>
}
