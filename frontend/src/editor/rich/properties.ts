import { ParserReady, SerializerReady, editorStateTimerCtx, parserCtx, serializerCtx } from '@milkdown/kit/core'
import { createTimer, type MilkdownPlugin } from '@milkdown/kit/ctx'
import { $nodeSchema, $view } from '@milkdown/kit/utils'
import { Fragment, type Node as ProseNode } from '@milkdown/kit/prose/model'
import { TextSelection } from '@milkdown/kit/prose/state'
import { undo, redo } from '@milkdown/kit/prose/history'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, drawSelection } from '@codemirror/view'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { yaml } from '@codemirror/lang-yaml'
import { StreamLanguage } from '@codemirror/language'
import { toml } from '@codemirror/legacy-modes/mode/toml'
import { codeTheme } from '../codeTheme'
import { splitProperties } from '../documentProperties'
import { frontmatterEnd } from '../sourceProtection'

export const propertyNodeName = 'document_properties'
const schema = $nodeSchema(propertyNodeName, () => ({
  group: 'block', content: 'text*', marks: '', code: true, defining: true, isolating: true,
  attrs: { kind: { default: 'yaml' } },
  parseDOM: [{ tag: '[data-document-properties]', preserveWhitespace: 'full' }],
  toDOM: () => ['pre', { 'data-document-properties': '' }, 0],
  // Whole-document boundaries are handled by the parser/serializer wrapper below.
  parseMarkdown: { match: () => false, runner: () => {} },
  toMarkdown: { match: node => node.type.name === propertyNodeName, runner: (state, node) => { state.addNode('code', undefined, node.textContent) } },
}))

/** Delegate the body to Milkdown while retaining the exact header source in
 * a text node. Both areas use ProseMirror transactions and the same history. */
const ready = createTimer('KernDocumentPropertiesReady')
const source: MilkdownPlugin = ctx => {
  ctx.record(ready).update(editorStateTimerCtx, timers => [...timers, ready])
  return async () => {
    await Promise.all([ctx.wait(ParserReady), ctx.wait(SerializerReady)])
    const parse = ctx.get(parserCtx), serialize = ctx.get(serializerCtx)
    let original: { source: string; canonical: string } | undefined
    let previousBody: ProseNode | undefined
    let previousSource = ''
    ctx.set(parserCtx, markdown => {
      const properties = splitProperties(markdown)
      const body = parse(properties?.body ?? markdown)
      if (!body) return body
      // Keep the initial source even if clipboard parsing later uses this parser.
      original ??= { source: properties?.body ?? markdown, canonical: serialize(body) }
      if (!properties) return body
      const node = schema.type(ctx).create({ kind: properties.kind }, properties.raw ? body.type.schema.text(properties.raw) : undefined)
      return body.copy(Fragment.from(node).append(body.content))
    })
    ctx.set(serializerCtx, doc => {
      const first = doc.firstChild
      const properties = first?.type.name === propertyNodeName ? first : undefined
      const body = properties ? doc.copy(doc.content.cut(properties.nodeSize)) : doc
      if (!previousBody?.eq(body)) {
        const canonical = serialize(body)
        // Heading IDs and list labels are editor bookkeeping, not Markdown edits.
        // Comparing the library's serialization also restores exact source on undo.
        previousSource = canonical === original?.canonical ? original.source : canonical
        previousBody = body
      }
      const raw = properties?.textContent ?? ''
      // An existing separator is part of the preserved source. Only a newly
      // entered body after a closing fence at EOF needs one added.
      const separator = raw && previousSource && frontmatterEnd(raw) === raw.length ? (raw.includes('\r\n') ? '\r\n\r\n' : '\n\n') : ''
      return raw + separator + previousSource
    })
    ctx.done(ready)
    return () => { ctx.clearTimer(ready) }
  }
}

const view = $view(schema.node, () => (initial, outer, getPos) => {
  let node = initial, updating = false, disposed = false
  const dom = document.createElement('section')
  dom.className = 'document-properties'; dom.contentEditable = 'false'
  const toggle = document.createElement('button')
  toggle.type = 'button'; toggle.className = 'properties-toggle'
  toggle.setAttribute('aria-label', '文档属性'); toggle.setAttribute('aria-expanded', 'false')
  const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  chevron.classList.add('properties-chevron'); chevron.setAttribute('viewBox', '0 0 16 16'); chevron.setAttribute('aria-hidden', 'true')
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  arrow.setAttribute('d', 'm6 4 4 4-4 4'); arrow.setAttribute('fill', 'none'); arrow.setAttribute('stroke', 'currentColor'); arrow.setAttribute('stroke-width', '1.5'); chevron.append(arrow)
  const title = document.createElement('span'); title.textContent = `文档属性 · ${node.attrs.kind.toUpperCase()}`
  toggle.append(chevron, title)
  const panel = document.createElement('div'); panel.className = 'properties-panel'; panel.hidden = true
  const message = document.createElement('div'); message.className = 'properties-message'; message.setAttribute('role', 'status')
  const mount = document.createElement('div'); mount.className = 'properties-editor'
  panel.append(mount); dom.append(toggle, message, panel)
  let cm: EditorView | undefined
  function validate() {
    const properties = splitProperties(node.textContent)
    message.textContent = properties?.problem ?? (properties ? '' : '属性边界已改变，切换模式后按原文显示。')
    message.hidden = !message.textContent
  }
  function open() {
    if (disposed) return
    panel.hidden = false; toggle.setAttribute('aria-expanded', 'true')
    if (cm) { cm.requestMeasure(); return }
    cm = new EditorView({ parent: mount, state: EditorState.create({ doc: node.textContent, extensions: [
      node.attrs.kind === 'toml' ? StreamLanguage.define(toml) : yaml(), codeTheme, drawSelection(),
      EditorView.theme({ '&': { height: 'auto', backgroundColor: 'var(--code-bg)' }, '.cm-scroller': { maxHeight: '320px', lineHeight: '1.75' }, '.cm-content': { padding: '8px', fontSize: '12px' } }),
      EditorView.contentAttributes.of({ 'aria-label': '文档属性原文', spellcheck: 'false' }),
      EditorView.editable.of(outer.editable),
      keymap.of([
        { key: 'Mod-z', run: () => undo(outer.state, outer.dispatch) },
        { key: 'Mod-y', run: () => redo(outer.state, outer.dispatch) },
        { key: 'Mod-Shift-z', run: () => redo(outer.state, outer.dispatch) },
        { key: 'Escape', run: () => { collapse(); toggle.focus(); return true } },
        { key: 'Mod-Enter', run: () => { const pos = getPos(); if (pos == null) return false; outer.dispatch(outer.state.tr.setSelection(TextSelection.near(outer.state.doc.resolve(pos + node.nodeSize))).scrollIntoView()); outer.focus(); return true } },
        ...defaultKeymap, indentWithTab,
      ]),
      EditorView.updateListener.of(update => {
        if (updating || disposed || (!update.docChanged && !update.selectionSet && !update.focusChanged)) return
        const pos = getPos(); if (pos == null || !cm?.hasFocus) return
        const tr = outer.state.tr
        let offset = pos + 1
        update.changes.iterChanges((from, to, newFrom, newTo, inserted) => {
          tr.insertText(inserted.toString(), offset + from, offset + to)
          offset += newTo - newFrom - (to - from)
        })
        const selection = update.state.selection.main
        tr.setSelection(TextSelection.create(tr.doc, pos + 1 + selection.anchor, pos + 1 + selection.head))
        updating = true
        try { outer.dispatch(tr) } finally { updating = false }
      }),
    ] }) })
  }
  function collapse() { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false') }
  toggle.onclick = () => { if (panel.hidden) open(); else collapse() }
  dom.addEventListener('kern-properties-reveal', event => {
    open()
    const range = (event as CustomEvent<{ anchor: number; head: number } | undefined>).detail
    if (cm && range) {
      updating = true
      try { cm.dispatch({ selection: range, scrollIntoView: true }) } finally { updating = false }
    }
  })
  validate()
  return {
    dom, stopEvent: () => true, ignoreMutation: () => true,
    setSelection(anchor, head) {
      open(); if (!cm) return
      updating = true
      try { const max = cm.state.doc.length; cm.dispatch({ selection: { anchor: Math.min(anchor, max), head: Math.min(head, max) }, scrollIntoView: true }); cm.focus() }
      finally { updating = false }
    },
    update(next) {
      if (next.type !== node.type) return false
      node = next
      if (cm && cm.state.doc.toString() !== next.textContent) {
        updating = true
        try { cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: next.textContent } }) }
        finally { updating = false }
      }
      validate(); return true
    },
    destroy() { disposed = true; cm?.destroy() },
  }
})
export const documentProperties = [...schema, source, view]
