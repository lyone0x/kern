import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, FilePlus2, FolderOpen, Info, ExternalLink } from 'lucide-react'
import { PaneDivider } from '../features/shell/PaneDivider'
import { TitleBar } from '../features/shell/TitleBar'
import { StatusBar } from '../features/shell/StatusBar'
import { FileTreeCard } from '../features/workspace/FileTreeCard'
import { OutlineCard } from '../features/outline/OutlineCard'
import { SearchDialogs } from '../features/search/SearchDialogs'
import { FindBar } from '../features/search/FindBar'
import { AppDialogs } from '../features/shell/AppDialogs'
import { EditorHost } from '../editor/EditorHost'
import type { EditorHandle, Heading } from '../editor/contract'
import { isInsideDirectory, appError } from '../platform/contract'
import { platform } from '../platform'
import { useAppStore } from './store'
import { useCommands } from './useCommands'
import { useDesktop } from './useDesktop'
import { AgentCanvas, AgentFiles, AgentFlow } from '../features/agent/AgentSpace'
import { useSpace } from './agentSpace'
import { SpaceOverview } from '../features/agent/SpaceOverview'
import { RecoveryNotice } from '../features/agent/RecoveryNotice'
import { AgentNotice } from '../features/documents/AgentNotice'
import '../styles/editor.css'
import '../styles/dialogs.css'

export function App() {
  const s = useAppStore()
  const space = useSpace()
  const doc = s.activeId ? s.documents[s.activeId] : null
  const [headings, setHeadings] = useState<Heading[]>([])
  const [activeHeading, setActiveHeading] = useState<string | null>(null)
  const [handle, setHandle] = useState<EditorHandle | null>(null)
  const card = useRef<HTMLElement>(null)
  useCommands()
  useDesktop()
  const readySent = useRef(false)
  useEffect(() => {
    if (readySent.current || s.startup !== 'ready' || doc && !handle) return
    readySent.current = true
    void platform.ready?.().catch(error => { readySent.current = false; useAppStore.getState().notify(appError(error).message) })
  }, [s.startup, doc, handle])
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1023px)')
    const resize = () => { if (narrow.matches) useSpace.setState({ files: false, flow: false }) }
    narrow.addEventListener('change', resize); resize()
    return () => narrow.removeEventListener('change', resize)
  }, [])
  useEffect(() => { if (!doc) setHeadings([]); setActiveHeading(null) }, [doc?.id])
  const onHeadings = useCallback((value: Heading[]) => setHeadings(value), [])
  const onReady = useCallback((value: EditorHandle | null) => setHandle(value), [])
  const updateActiveHeading = () => {
    if (doc?.mode === 'source') {
      const position = handle?.firstVisiblePosition?.()
      if (position !== undefined) {
        let selected = headings[0]?.id ?? null
        for (const heading of headings) { if (heading.position > position) break; selected = heading.id }
        setActiveHeading(selected)
      }
      return
    }
    if (!card.current) return
    const elements = [...card.current.querySelectorAll<HTMLElement>('.ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4')]
    const top = card.current.getBoundingClientRect().top + 110
    let index = 0
    for (let i = 0; i < elements.length; i++) if (elements[i].getBoundingClientRect().top < top) index = i
    setActiveHeading(headings[index]?.id ?? null)
  }
  const detached = doc?.path && !s.directories.some(dir => isInsideDirectory(doc.path, dir.path))
  const width = s.width === 'standard' ? '780px' : s.width === 'wide' ? '960px' : '100%'
  return <div className="app" style={{ '--document-width': width, '--left-width': `${s.leftWidth}px`, '--right-width': `${s.rightWidth}px`, '--body-size': `${s.fontSize}px` } as React.CSSProperties}>
    <TitleBar />
    <div className="workspace">
      <div className="workspace-panes" inert={space.overview || s.updating && s.closingWindow} aria-hidden={space.overview || undefined}>
      <button className={`pane-scrim ${(space.agent ? space.files || space.flow : s.leftOpen || s.rightOpen) ? 'visible' : ''}`} aria-label="关闭侧栏遮罩" tabIndex={-1} onClick={() => space.agent ? useSpace.setState({files:false,flow:false}) : useAppStore.setState({ leftOpen: false, rightOpen: false })} />
      {space.agent ? <AgentFiles/> : <FileTreeCard />}
      {(space.agent?space.files:s.leftOpen) && <PaneDivider side="left" />}
      {(space.agent?space.flow:s.rightOpen) && <PaneDivider side="right" />}
      <main className={`inset-card editor-card ${space.agent?'pane-hidden':''}`} inert={space.agent} ref={card} onScrollCapture={updateActiveHeading} aria-label="文档编辑区">
        <RecoveryNotice />
        {s.startupError && <div className="editor-banner error" role="alert"><AlertCircle size={14} /><span>{s.startupError}</span>{s.startup === 'error' && <button onClick={() => void s.initialize()}>重试</button>}</div>}
        {s.watchError && <div className="editor-banner error" role="alert"><AlertCircle size={14} /><span>{s.watchError}</span><button onClick={() => useAppStore.setState(state => ({ watchRevision: state.watchRevision + 1 }))}>重试监听</button></div>}
        {s.startup === 'loading' ? <div className="pane-empty" role="status">正在恢复工作区…</div> : doc ? <>
          {(doc.externalDeleted || doc.externalError) && <div className="editor-banner error" role="alert"><AlertCircle size={14} /><span>{doc.externalDeleted ? '文件已被移走或删除，当前内容仍保留。' : doc.externalError}</span><button onClick={() => void s.refreshDocument(doc.id)}>重试读取</button><button onClick={() => void s.saveDocument(doc.id, true)}>另存为…</button></div>}
          {doc.externalContent !== undefined && <div className="editor-banner warning" role="alert"><AlertCircle size={14} /><span>文件在外部被修改。请选择要保留的内容。</span><button onClick={() => s.resolveConflict(doc.id, true)}>重新加载</button><button onClick={() => s.resolveConflict(doc.id, false)}>保留当前</button></div>}
          <AgentNotice doc={doc} />
          {doc.assetError && <div className="editor-banner error" role="alert"><AlertCircle size={14} /><span>{doc.assetError}</span><button onClick={() => useAppStore.setState(state => ({ documents: { ...state.documents, [doc.id]: { ...state.documents[doc.id], assetError: undefined } } }))}>关闭提示</button></div>}
          {doc.error && <div className="editor-banner error" role="alert"><AlertCircle size={14} /><span>{doc.error}</span><button onClick={() => void s.saveDocument(doc.id)}>重试</button></div>}
          {doc.forceCM6 && <div className="editor-banner warning"><Info size={14} /><span>文件较大，已使用源码模式。</span><span className="banner-meta">{doc.content.split('\n').length.toLocaleString()} 行</span></div>}
          {detached && <div className="editor-banner"><ExternalLink size={13} /><span>这份文档不在当前挂载目录中。</span><button onClick={() => s.pinDocument(doc.id)}>固定所在目录</button></div>}
          {s.findOpen && <FindBar editor={handle} />}
          <EditorHost document={doc} onHeadings={onHeadings} onReady={onReady} />
        </> : <div className="empty-editor"><div className="empty-editor-inner"><img src="./icons/kern-full.svg" width="64" height="64" alt="Kern" /><h1>把想法留在这里</h1><p>新建一篇文档，或打开已有的 Markdown 文件。你的目录始终在原处。</p><div className="empty-actions"><button className="primary-button" onClick={s.newDocument}><FilePlus2 size={14} />新建文档</button><button className="secondary-button" data-popover-anchor="open" aria-haspopup="dialog" aria-expanded={s.overlay === 'open'} onClick={() => s.openOverlay('open')}><FolderOpen size={14} />打开文件</button></div></div></div>}
      </main>
      {space.agent ? <><AgentCanvas/><AgentFlow/></> : <OutlineCard headings={headings} activeHeading={activeHeading ?? headings[0]?.id ?? null} onSelect={heading => {
        handle?.scrollToHeading(heading.position); setActiveHeading(heading.id)
        if (window.innerWidth < 1024) useAppStore.setState({ rightOpen: false })
      }} />}
      </div>
      {space.overview && <SpaceOverview />}
    </div>
    <StatusBar />
    <SearchDialogs />
    <AppDialogs />
  </div>
}
