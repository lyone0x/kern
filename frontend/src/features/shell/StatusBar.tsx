import { useMemo, useState } from 'react'
import { useSpace,toggleSpace,useSelection } from '../../app/agentSpace'
import { useAgent } from '../../app/agentState'
import { pauseAgent } from '../../app/agentSync'
import { Check } from 'lucide-react'
import { Popover } from '../../ui/Popover'
import { useAppStore, isDirty } from '../../app/store'
import { isInsideDirectory } from '../../platform/contract'
import { platform } from '../../platform'

export function StatusBar() {
  const doc = useAppStore(s => s.activeId ? s.documents[s.activeId] : null)
  const text = doc?.content ?? ''
  // Scrolling, focus and Agent notifications do not change the text. Avoid
  // allocating a second copy and an array of every line on each notification.
  const stats = useMemo(() => {
    let lines = 1
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines++
    return `${text.replace(/\s/g,'').length.toLocaleString()} 字符 · ${lines.toLocaleString()} 行`
  }, [text])
  const dirs = useAppStore(s => s.directories)
  const theme = useAppStore(s => s.theme)
  const setTheme = useAppStore(s => s.setTheme)
  const toggleMode = useAppStore(s => s.toggleMode)
  const width = useAppStore(s => s.width)
  const setWidth = useAppStore(s => s.setWidth)
  const fontSize = useAppStore(s => s.fontSize)
  const setFontSize = useAppStore(s => s.setFontSize)
  const config = useAppStore(s => s.config)
  const setAutoSave = useAppStore(s => s.setAutoSave)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const detached = doc?.path && !dirs.some(dir => isInsideDirectory(doc.path, dir.path))
  const {paused,activities}=useAgent(s=>s.session); const observing=useSpace(s=>s.agent), selection=useSelection()
  const edits=new Set(activities.filter(a=>a.status==='applied'&&!a.undoOf).map(a=>a.path)).size
  const native = platform.kind === 'wails'
  const saveState = !doc ? '就绪' : doc.saveState === 'saving' ? (native ? '正在保存…' : '正在保留…') : doc.saveState === 'error' ? '保存失败' : isDirty(doc) ? '未保存' : native ? (doc.path ? '已保存' : '未保存') : doc.modTime ? '已保留（内存）' : '预览文档'
  return <><footer className="statusbar">
    <div className="status-path">
      {detached && <span className="detached-badge">游离</span>}
      {observing?<span title={selection?.path}>Agent 空间 · {selection?.path || '就绪'}</span>:<><span title={doc?.path ?? '未命名文档'}>{doc ? doc.path ?? doc.name : 'Kern'}</span>
      <span className="status-separator">|</span><span className={doc?.saveState === 'error' ? 'error-text' : ''} role="status">{saveState}</span></>}
    </div>
    <div className="status-details">
      {!native && <span className="preview-label" title="数据仅在当前页面内存中；刷新会重置">界面预览</span>}
      {!observing && doc && <><span>{stats}</span><span className="status-separator">|</span><button className="status-mode" title="切换预览 / 源码 (Ctrl+/)" onClick={toggleMode}>{doc.mode === 'source' ? '源码' : '预览'}</button></>}
      <button className="status-width" title="正文与保存设置" aria-label="正文与保存设置" data-popover-anchor="settings" aria-haspopup="dialog" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(value => !value)}>{width === 'standard' ? '标准' : width === 'wide' ? '宽屏' : '铺满'}</button>
      {native && <button className="agent-status" aria-label={observing?'返回人类空间':'打开 Agent 空间'} title="切换空间 (Ctrl+Shift+A)" onClick={()=>toggleSpace()}>{observing?'返回人类空间':paused?'Agent 已暂停':edits?`Agent 已改 ${edits} 篇`:'Agent 空间'}</button>}
      <span className="status-encoding">UTF-8{doc?.bom ? ' BOM' : ''} · {doc?.newline ?? 'LF'}</span><span className="status-separator">|</span>
      <button onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>{theme === 'light' ? '浅色' : '深色'}</button>
    </div>
  </footer>
    <Popover open={settingsOpen} onClose={() => setSettingsOpen(false)} label="正文与保存设置" anchor='[data-popover-anchor="settings"]' align="end" role="menu">
      {(['standard', 'wide', 'full'] as const).map((value, index) => <button className="popover-item" role="menuitem" key={value}
        onClick={() => { setWidth(value); setSettingsOpen(false) }}>{['标准宽度', '宽屏宽度', '铺满宽度'][index]}{width === value && <Check size={14} aria-label="已选择" />}</button>)}
      <div className="popover-separator" role="separator" />
      <div className="popover-row font-size-row"><span>正文字号</span><button type="button" role="menuitem" aria-label="减小正文字号" title="减小正文字号" disabled={fontSize <= 10} onClick={() => setFontSize(fontSize - 1)}>−</button><output>{fontSize} px</output><button type="button" role="menuitem" aria-label="增大正文字号" title="增大正文字号" disabled={fontSize >= 32} onClick={() => setFontSize(fontSize + 1)}>+</button></div>
      {native && <button className="popover-item" role="menuitem" onClick={()=>void pauseAgent()}>{paused?'恢复 Agent 写入':'暂停 Agent 写入'}</button>}
      {native && config && <><div className="popover-separator" role="separator" /><button className="popover-item" role="menuitem" onClick={() => setAutoSave(!config.autoSave)}>{config.autoSave ? '关闭自动保存' : '开启自动保存'}{config.autoSave && <Check size={14} aria-label="已开启" />}</button></>}
    </Popover>
  </>
}
