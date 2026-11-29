import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { platform } from '../../platform'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, serializerCtx } from '@milkdown/kit/core'
import { commonmark, imageSchema, createCodeBlockCommand } from '@milkdown/kit/preset/commonmark'
import { gfm, insertTableCommand } from '@milkdown/kit/preset/gfm'
import { history } from '@milkdown/kit/plugin/history'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { $prose, callCommand } from '@milkdown/kit/utils'
import { Plugin, TextSelection } from '@milkdown/kit/prose/state'
import type { EditorView as ProseView } from '@milkdown/kit/prose/view'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { codeBlockComponent, codeBlockConfig } from '@milkdown/kit/component/code-block'
import { listItemBlockComponent, listItemBlockConfig } from '@milkdown/kit/component/list-item-block'
import { languages } from '@codemirror/language-data'
import { Bold, Italic, Strikethrough, Code, Quote, List, ListOrdered, Table, SquareCode, ChevronDown } from 'lucide-react'
import { codeTheme } from '../codeTheme'
import { imageView } from './imageView'
import { richContext } from './context'
import { richCommand, canFormat as allowsFormat } from './commands'
import type { FormatCommand } from '../context'
import { ImagePathPopover, type SelectedImage } from './ImagePathPopover'
import { mathExtension } from './math'
import { documentProperties, propertyNodeName } from './properties'
import { diagramExtension } from './diagram'
import { tableTools } from './table'
import { cleanClipboardHTML } from './paste'
import { settledImage } from '../imageTokens'
import type { EditorHandle, EditorViewport, Heading } from '../contract'
import { IconButton } from '../../ui/Button'
import '@milkdown/kit/prose/view/style/prosemirror.css'
import '@milkdown/kit/prose/tables/style/tables.css'

function collectHeadings(doc: ProseNode): Heading[] {
  const headings: Heading[] = []
  doc.descendants((node, position) => {
    if (node.type.name === 'heading' && node.attrs.level <= 4)
      headings.push({ id: `rich-${position}`, level: node.attrs.level as number, text: node.textContent, position })
  })
  return headings
}

/** Search only text nodes, so replacing a match cannot delete Markdown structure. */
function textMatches(view: ProseView, query: string, caseSensitive: boolean) {
  const results: { from: number; to: number }[] = []
  if (!query) return results
  const needle = caseSensitive ? query : query.toLocaleLowerCase()
  view.state.doc.descendants((node, position) => {
    if (!node.isText || !node.text) return
    const text = caseSensitive ? node.text : node.text.toLocaleLowerCase()
    let start = 0
    while (start <= text.length - needle.length) {
      const index = text.indexOf(needle, start)
      if (index < 0) break
      results.push({ from: position + index, to: position + index + query.length })
      start = index + Math.max(query.length, 1)
    }
  })
  return results
}

export default function RichEditor({ content, documentPath, onChange, onHeadings, onReady, onDispose }: {
  content: string; documentPath: string | null; onChange(content: string): void; onHeadings(headings: Heading[]): void; onReady(handle: EditorHandle | null): void; onDispose(viewport: EditorViewport): void
}) {
  const root = useRef<HTMLDivElement>(null)
  const path = useRef(documentPath)
  path.current = documentPath
  useLayoutEffect(() => { root.current?.querySelectorAll('.kern-image').forEach(node => node.dispatchEvent(new Event('kern-image-refresh'))) }, [documentPath])
  useEffect(() => {
    let disposed = false
    let off: (() => void) | undefined
    const key = (value: string) => value.replaceAll('\\', '/').toLowerCase()
    void platform.onAssetsChanged?.(documents => {
      if (!path.current || !documents.some(doc => key(doc) === key(path.current!))) return
      root.current?.querySelectorAll('.kern-image').forEach(node => node.dispatchEvent(new Event('kern-image-refresh')))
    }).then(unsubscribe => { if (disposed) unsubscribe(); else off = unsubscribe }).catch(() => {})
    return () => { disposed = true; off?.() }
  }, [])
  const instance = useRef<Editor | null>(null)
  const formatApplied = useRef(false)
  const callbacks = useRef({ onChange, onHeadings, onReady, onDispose })
  callbacks.current = { onChange, onHeadings, onReady, onDispose }
  const initial = useRef(content)
  const [ready, setReady] = useState(false)
  const [editingProperties, setEditingProperties] = useState(false)
  const [selectedImage, setSelectedImage] = useState<SelectedImage | null>(null)
  useEffect(() => { setSelectedImage(null) }, [documentPath])
  const [error, setError] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!root.current) return
    const scroller = root.current.closest<HTMLElement>('.rich-scroller')!
    // Isolate asynchronous Milkdown lifecycles when React StrictMode remounts effects.
    const mount = document.createElement('div')
    root.current.appendChild(mount)
    let publicHandle: EditorHandle | null = null
    let cancelled = false
    let currentMarkdown = initial.current
    let outlineKey = ''
    const publishHeadings = (doc: ProseNode) => {
      if (cancelled) return
      const headings = collectHeadings(doc)
      const key = JSON.stringify(headings)
      if (key !== outlineKey) { outlineKey = key; callbacks.current.onHeadings(headings) }
    }
    const integration = $prose(ctx => new Plugin({
      props: { nodeViews: { image: node => imageView(node, () => path.current,
        selected => { if (!cancelled) setSelectedImage(selected) },
        element => { if (!cancelled) setSelectedImage(current => current?.element === element ? null : current) }) } },
      appendTransaction(_transactions, _oldState, state) {
        const tr = state.tr
        state.doc.descendants((node, pos) => {
          if (node.type.name !== 'image') return
          const src = settledImage(String(node.attrs.src))
          if (src === undefined) return
          const mapped = tr.mapping.map(pos)
          if (src === null) tr.delete(mapped, mapped + node.nodeSize)
          else tr.setNodeMarkup(mapped, undefined, { ...node.attrs, src })
        })
        return tr.docChanged ? tr.setMeta('addToHistory', false) : null
      },
      view(view) {
        publishHeadings(view.state.doc)
        return {
          update(next, previous) {
            if (cancelled) return
            setEditingProperties(!allowsFormat(next.state))
            if (previous.doc.eq(next.state.doc)) return
            // Synchronous snapshots avoid losing the final keystroke on mode/tab changes.
            currentMarkdown = ctx.get(serializerCtx)(next.state.doc)
            callbacks.current.onChange(currentMarkdown)
            publishHeadings(next.state.doc)
          },
        }
      },
    }))
    const editor = Editor.make().config(ctx => {
      ctx.set(rootCtx, mount)
      ctx.update(editorViewOptionsCtx, options => ({ ...options, transformPastedHTML: cleanClipboardHTML }))
      ctx.set(defaultValueCtx, initial.current)
      ctx.update(codeBlockConfig.key, config => ({ ...config, languages, extensions: codeTheme,
        copyText: '复制', searchPlaceholder: '搜索语言', noResultText: '没有匹配的语言',
        copyIcon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/></svg>',
        searchIcon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg>',
        clearSearchIcon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m6 6 12 12M6 18 18 6"/></svg>',
        expandIcon: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m7 10 5 5 5-5"/></svg>',
      }))
      ctx.update(listItemBlockConfig.key, config => ({ ...config, renderLabel({ checked, label, listType }) {
        if (checked == null) return listType === 'bullet'
          ? '<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>' : label
        return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="2" y="2" width="12" height="12" rx="3"/>${checked ? '<path d="m4.5 8 2.2 2.2 4.8-4.5"/>' : ''}</svg>`
      } }))
    }).use(commonmark).use(gfm).use(history).use(clipboard).use(codeBlockComponent).use(listItemBlockComponent).use(mathExtension).use(diagramExtension).use(tableTools).use(documentProperties).use(integration)
    instance.current = editor
    void editor.create().then(() => {
      if (cancelled) { void editor.destroy(); mount.remove(); return }
      const view = editor.action(ctx => ctx.get(editorViewCtx))
      view.dom.setAttribute('aria-label', 'Markdown 预览编辑器')
      view.dom.setAttribute('role', 'textbox')
      view.dom.setAttribute('aria-multiline', 'true')
      view.dom.setAttribute('spellcheck', 'false')
      const handle: EditorHandle = {
        context: (target, point) => { const context = editor.action(ctx => richContext(ctx, target, point)); setSelectedImage(null); return context },
        getMarkdown: () => currentMarkdown,
        setDropPoint(x, y) { const found = view.posAtCoords({ left: x, top: y }); if (found) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(found.pos)))) },
        insertImage(src) {
          editor.action(ctx => {
            const pos = view.state.selection.to
            const tr = view.state.tr.insert(pos, imageSchema.type(ctx).create({ src, alt: '图片' }))
            tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos + 1, tr.doc.content.size))))
            view.dispatch(tr)
          })
        },
        resolveImage(token, src) {
          const matches: { node: ProseNode; pos: number }[] = []
          view.state.doc.descendants((node, pos) => { if (node.type.name === 'image' && node.attrs.src === token) matches.push({ node, pos }) })
          if (!matches.length) return false
          const tr = view.state.tr
          for (const { node, pos } of matches.reverse()) {
            if (src === null) tr.delete(pos, pos + node.nodeSize)
            else tr.setNodeMarkup(pos, undefined, { ...node.attrs, src })
          }
          view.dispatch(tr)
          return true
        },
        focus: () => view.focus(),
        captureView: () => ({ anchor: view.state.selection.anchor, head: view.state.selection.head, scrollTop: scroller.scrollTop,
          scrollRatio: scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight) }),
        restoreView(viewport) {
          const start = view.state.doc.firstChild?.type.name === propertyNodeName ? view.state.doc.firstChild.nodeSize + 1 : 0
          const clamp = (pos: number) => Math.min(Math.max(0, pos === 0 ? start : pos), view.state.doc.content.size)
          const selection = TextSelection.between(view.state.doc.resolve(clamp(viewport.anchor)), view.state.doc.resolve(clamp(viewport.head)))
          view.dispatch(view.state.tr.setSelection(selection))
          requestAnimationFrame(() => { if (!cancelled) scroller.scrollTop = viewport.scrollTop ?? viewport.scrollRatio * Math.max(0, scroller.scrollHeight - scroller.clientHeight) })
        },
        scrollToHeading(position) {
          const target = view.nodeDOM(position)
          if (target instanceof HTMLElement) target.scrollIntoView({ block: 'start', behavior: 'auto' })
        },
        find(query, caseSensitive, backwards) {
          const matches = textMatches(view, query, caseSensitive)
          if (!matches.length) return 0
          const selection = view.state.selection
          const next = backwards
            ? [...matches].reverse().find(match => match.to <= selection.from) ?? matches[matches.length - 1]
            : matches.find(match => match.from >= selection.to) ?? matches[0]
          const position = view.state.doc.resolve(next.from)
          if (position.parent.type.name === propertyNodeName) {
            const dom = view.nodeDOM(position.before())
            dom?.dispatchEvent(new CustomEvent('kern-properties-reveal', { detail: { anchor: position.parentOffset, head: position.parentOffset + next.to - next.from } }))
          }
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, next.from, next.to)).scrollIntoView())
          return matches.length
        },
        replace(query, replacement, caseSensitive, all) {
          const matches = textMatches(view, query, caseSensitive)
          if (!matches.length) return
          const selection = view.state.selection
          const target = all ? matches : [matches.find(match => match.from >= selection.from) ?? matches[0]]
          const transaction = view.state.tr
          for (const match of [...target].reverse()) transaction.insertText(replacement, match.from, match.to)
          view.dispatch(transaction.scrollIntoView())
        },
      }
      publicHandle = handle
      callbacks.current.onReady(handle)
      setReady(true)
    }).catch(reason => { if (!cancelled) setError(String(reason)) })
    return () => {
      if (publicHandle) callbacks.current.onDispose(publicHandle.captureView())
      cancelled = true
      callbacks.current.onReady(null)
      instance.current = null
      // create() may still be waiting for plugins; its completion handles that case.
      if (editor.status === 'Created') void editor.destroy()
      mount.remove()
    }
  }, [])
  const canFormat = ready && !editingProperties
  const run = (command: () => void) => { if (canFormat && instance.current) { command(); instance.current.action(ctx => ctx.get(editorViewCtx).focus()) } }
  const format = (command: FormatCommand) => run(() => instance.current?.action(ctx => { const view = ctx.get(editorViewCtx); if (allowsFormat(view.state)) richCommand(ctx, command)(view.state, view.dispatch, view) }))
  return <>
    <div className="format-toolbar" role="toolbar" aria-label="文本格式">
      <DropdownMenu.Root modal={false} onOpenChange={open => { if (open) formatApplied.current = false }}>
        <DropdownMenu.Trigger asChild><button type="button" className="format-trigger" aria-label="设置段落格式" disabled={!canFormat}>正文<ChevronDown size={12} /></button></DropdownMenu.Trigger>
        <DropdownMenu.Portal><DropdownMenu.Content className="menu-popup format-menu" sideOffset={4} collisionPadding={6} align="start" onCloseAutoFocus={event => {
          if (!formatApplied.current) return
          event.preventDefault()
          instance.current?.action(ctx => ctx.get(editorViewCtx).focus())
        }}>
          {[0, 1, 2, 3, 4].map(level => <DropdownMenu.Item key={level} onSelect={() => {
            formatApplied.current = true
            format(level ? `heading${level}` as FormatCommand : 'paragraph')
          }}>{level ? `标题 ${level}` : '正文'}</DropdownMenu.Item>)}
        </DropdownMenu.Content></DropdownMenu.Portal>
      </DropdownMenu.Root>
      <span className="divider" />
      <div className="button-group" onMouseDown={e => e.preventDefault()}>
        <IconButton label="粗体 (Ctrl+B)" disabled={!canFormat} onClick={() => format('bold')}><Bold size={14} /></IconButton>
        <IconButton label="斜体 (Ctrl+I)" disabled={!canFormat} onClick={() => format('italic')}><Italic size={14} /></IconButton>
        <IconButton label="删除线" disabled={!canFormat} onClick={() => format('strike')}><Strikethrough size={14} /></IconButton>
        <IconButton label="行内代码" disabled={!canFormat} onClick={() => format('inlineCode')}><Code size={15} /></IconButton>
        <span className="divider" />
        <IconButton label="引用" disabled={!canFormat} onClick={() => format('quote')}><Quote size={14} /></IconButton>
        <IconButton label="无序列表" disabled={!canFormat} onClick={() => format('bulletList')}><List size={15} /></IconButton>
        <IconButton label="有序列表" disabled={!canFormat} onClick={() => format('orderedList')}><ListOrdered size={15} /></IconButton>
        <span className="divider" />
        <IconButton label="插入表格" disabled={!canFormat} onClick={() => run(() => instance.current?.action(callCommand(insertTableCommand.key, { row: 3, col: 3 })))}><Table size={14} /></IconButton>
        <IconButton label="代码块" disabled={!canFormat} onClick={() => run(() => instance.current?.action(callCommand(createCodeBlockCommand.key)))}><SquareCode size={14} /></IconButton>
      </div>
      <span className="toolbar-hint">Markdown</span>
    </div>
    {error && <div className="editor-banner error" role="alert">编辑器无法启动：{error}</div>}
    <div className="editor-scroller rich-scroller"><div className="rich-editor" ref={root} />{!ready && !error && <div className="editor-loading">正在打开文档…</div>}</div>
    <ImagePathPopover image={selectedImage} onClose={() => setSelectedImage(null)} />
  </>
}
