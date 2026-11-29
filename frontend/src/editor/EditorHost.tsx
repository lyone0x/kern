import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DocumentSession } from '../app/store'
import { useAppStore } from '../app/store'
import type { EditorHandle, EditorViewport, Heading } from './contract'
import { importImages, registerImageEditor } from './imageImport'

import { SessionEditor } from './SessionEditor'
import { EditorContextMenu } from './EditorContextMenu'
import type { EditorContext } from './context'

const views = new Map<string, EditorViewport>()
const focusedViews = new Set<string>()
const readingPositions = new Map<string, { ratio: number; top: number; mode: string }>()

export function EditorHost(props: {
  document: DocumentSession; onHeadings(headings: Heading[]): void; onReady(handle: EditorHandle | null): void
}) {
  const doc = props.document
  return <EditorSession key={`${doc.id}:${doc.mode}:${doc.reloadVersion}`} {...props} />
}

function EditorSession({ document: doc, onHeadings, onReady }: {
  document: DocumentSession; onHeadings(headings: Heading[]): void; onReady(handle: EditorHandle | null): void
}) {
  const handle = useRef<EditorHandle | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const unregisterImages = useRef<(() => void) | null>(null)
  const pendingJump = useRef<number | undefined>(undefined)
  const [dragging, setDragging] = useState(false)
  const [context, setContext] = useState<EditorContext | null>(null)
  const openContext = (target: EventTarget, point?: { x: number; y: number }) => {
    if (useAppStore.getState().composing || !(target instanceof HTMLElement) || !target.closest('.ProseMirror,.cm-content')) return
    const next = handle.current?.context(target, point)
    if (next) setContext(next)
  }
  const viewKey = `${doc.id}:${doc.mode}`
  const editDocument = useAppStore(s => s.editDocument)
  const pendingLine = useAppStore(s => s.pendingLine)
  const dispose = useCallback((viewport: EditorViewport) => {
    // The DOM can already be detached during React cleanup. Keep the live scroll event snapshot.
    const position = readingPositions.get(doc.id)
    views.set(viewKey, { ...viewport, scrollRatio: position?.ratio ?? viewport.scrollRatio, scrollTop: position?.top ?? viewport.scrollTop })
  }, [doc.id, viewKey])
  const ready = useCallback((value: EditorHandle | null) => {
    if (pendingJump.current !== undefined) cancelAnimationFrame(pendingJump.current)
    unregisterImages.current?.()
    unregisterImages.current = value ? registerImageEditor(doc.id, value) : null
    handle.current = value
    onReady(value)
    if (!value) return
    const previous = views.get(viewKey)
    const position = readingPositions.get(doc.id)
    const ratio = position?.ratio ?? 0
    const scrollTop = position?.mode === doc.mode ? position.top : undefined
    const restore = previous ? { ...previous, scrollRatio: ratio, scrollTop } : { anchor: 0, head: 0, scrollRatio: ratio, scrollTop }
    value.restoreView(restore)
    if (focusedViews.delete(viewKey) && document.activeElement === document.body && useAppStore.getState().activeId === doc.id) value.focus()
    const line = useAppStore.getState().pendingLine
    if (line && value.scrollToLine) {
      pendingJump.current = requestAnimationFrame(() => {
        const current = useAppStore.getState()
        if (handle.current !== value || current.activeId !== doc.id || current.pendingLine !== line) return
        value.scrollToLine?.(line)
        value.focus()
        useAppStore.setState({ pendingLine: null })
      })
    }
  }, [doc.id, doc.mode, onReady, viewKey])
  useEffect(() => {
    if (pendingLine && handle.current?.scrollToLine) {
      handle.current.scrollToLine(pendingLine)
      handle.current.focus()
      useAppStore.setState({ pendingLine: null })
    }
  }, [pendingLine])
  useLayoutEffect(() => () => {
    // Clear the departing outline, not the incoming one: the child's layout
    // effect may already have published headings when this session mounts.
    if (pendingJump.current !== undefined) cancelAnimationFrame(pendingJump.current)
    onHeadings([])
    if (host.current?.contains(document.activeElement)) focusedViews.add(viewKey)
  }, [onHeadings, viewKey])
  useEffect(() => () => { useAppStore.setState({ composing: false }) }, [])
  return <div ref={host} className={`editor-host${dragging ? ' image-drop-target' : ''}`}
    onContextMenu={event => {
      if (!(event.target instanceof HTMLElement) || event.target.closest('input,textarea,select,button') || !event.target.closest('.ProseMirror,.cm-content')) return
      event.preventDefault(); event.stopPropagation()
      openContext(event.target, event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined)
    }}
    onKeyDownCapture={event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      if (event.nativeEvent.isComposing || event.keyCode === 229 || (event.target instanceof Element && event.target.closest('input,textarea,select,button'))) return
      event.preventDefault(); event.stopPropagation(); openContext(event.target)
    }}
    onPasteCapture={event => {
      const files = Array.from(event.clipboardData.files)
      if (!files.length) return
      event.preventDefault(); event.stopPropagation()
      void importImages(doc.id, files)
    }}
    onDragOverCapture={event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragging(true)
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
    onDropCapture={event => {
      setDragging(false)
      const files = Array.from(event.dataTransfer.files)
      if (!files.length) return
      event.preventDefault(); event.stopPropagation()
      handle.current?.setDropPoint?.(event.clientX, event.clientY)
      void importImages(doc.id, files)
    }}
    onCompositionStartCapture={() => { setContext(null); useAppStore.setState({ composing: true }) }}
    onCompositionEndCapture={() => useAppStore.setState({ composing: false })} onScrollCapture={() => {
    const scroller = host.current?.querySelector<HTMLElement>('.rich-scroller, .source-editor .cm-scroller')
    if (handle.current && scroller?.isConnected && scroller.clientHeight > 0) {
      readingPositions.set(doc.id, { ratio: scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight), top: scroller.scrollTop, mode: doc.mode })
    }
  }}>
    <SessionEditor mode={doc.mode} largeFile={doc.forceCM6} content={doc.content} documentPath={doc.path} onChange={content => editDocument(doc.id, content)} onHeadings={onHeadings} onReady={ready} onDispose={dispose} />
    {context && <EditorContextMenu key={`${context.point.x}:${context.point.y}`} context={context} documentId={doc.id} onClose={() => setContext(null)} />}
  </div>
}
