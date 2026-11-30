import { useLayoutEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, keymap } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { syntaxTree, bracketMatching } from '@codemirror/language'
import { search, SearchQuery, setSearchQuery, findNext, findPrevious, replaceNext, replaceAll } from '@codemirror/search'
import { codeTheme } from '../codeTheme'
import { codeContext } from './context'
import { imageMarkdown } from '../imageUtils'
import { imagePlaceholders } from './imagePlaceholder'
import { frontmatterEnd } from '../sourceProtection'
import { splitProperties } from '../documentProperties'
import type { EditorHandle, EditorViewport, Heading } from '../contract'

export default function SourceEditor({ content, largeFile, onChange, onHeadings, onReady, onDispose }: {
  content: string; largeFile: boolean; onChange(content: string): void; onHeadings(headings: Heading[]): void; onReady(handle: EditorHandle | null): void; onDispose(viewport: EditorViewport): void
}) {
  const root = useRef<HTMLDivElement>(null)
  const callbacks = useRef({ onChange, onHeadings, onReady, onDispose })
  callbacks.current = { onChange, onHeadings, onReady, onDispose }
  const initial = useRef({ content, largeFile })
  useLayoutEffect(() => {
    if (!root.current) return
    let destroyed = false
    let outlineKey = ''
    const metadataBoundary = (text: string) => frontmatterEnd(text) || (splitProperties(text)?.closed === false ? text.length : 0)
    let metadataEnd = initial.current.largeFile ? frontmatterEnd(initial.current.content) : metadataBoundary(initial.current.content)
    const publishOutline = (state: EditorState) => {
      const headings: Heading[] = []
      syntaxTree(state).iterate({ from: metadataEnd, enter(node) {
        if (node.to <= metadataEnd) return false
        const match = /^(?:ATXHeading|SetextHeading)([1-6])$/.exec(node.name)
        if (!match) return
        let from = node.from
        let to = node.to
        for (let child = node.node.firstChild; child; child = child.nextSibling) {
          if (child.name === 'HeaderMark') {
            if (child.from === node.from) from = child.to
            else to = child.from
          }
        }
        headings.push({ id: `source-${node.from}`, level: Number(match[1]), text: state.sliceDoc(from, to).trim(), position: node.from })
      } })
      const key = JSON.stringify(headings)
      if (key !== outlineKey) { outlineKey = key; callbacks.current.onHeadings(headings) }
    }
    const language = new Compartment()
    const deferLanguage = initial.current.largeFile
    const view = new EditorView({
      parent: root.current,
      state: EditorState.create({ doc: initial.current.content, extensions: [
        imagePlaceholders, language.of([]), history(), lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), bracketMatching(), search(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]), codeTheme,
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 源码编辑器', spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            const text = update.state.doc.toString()
            let firstChange = Infinity
            update.changes.iterChangedRanges(from => { firstChange = Math.min(firstChange, from) })
            // Editing the body cannot change an already closed block. Include the
            // character after its fence: editing that newline can invalidate it.
            if (!metadataEnd || firstChange <= metadataEnd) metadataEnd = metadataBoundary(text)
            callbacks.current.onChange(text)
          }
          if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) publishOutline(update.state)
        }),
      ] }),
    })
    // Give navigation and input priority. Starting the Markdown parser is
    // synchronous work even when it is attached via a compartment. Do not
    // spend that budget on a transient tab while the user is browsing files.
    // The editable CM document and its undo history already exist.
    let idle: number | undefined
    const attachLanguage = async () => {
      // Load the parser only after the editable document exists. A static import
      // makes the first large file wait for its entire grammar module chain.
      const { markdown } = await import('@codemirror/lang-markdown')
      if (destroyed) return
      metadataEnd = metadataBoundary(view.state.doc.toString())
      view.dispatch({ effects: language.reconfigure(markdown()) })
    }
    const loadLanguage = () => { void attachLanguage().catch(error => console.error('Markdown language loading failed; source text remains editable.', error)) }
    const settle = deferLanguage ? window.setTimeout(() => {
      if ('requestIdleCallback' in window) idle = window.requestIdleCallback(loadLanguage, { timeout: 250 })
      else loadLanguage()
    }, 100) : undefined
    if (!deferLanguage) loadLanguage()
    publishOutline(view.state)
    const handle: EditorHandle = {
      context: (_target, point) => codeContext(view, point),
      getMarkdown: () => view.state.doc.toString(),
      setDropPoint(x, y) { const pos = view.posAtCoords({ x, y }); if (pos !== null) view.dispatch({ selection: { anchor: pos } }) },
      insertImage(src) {
        const from = view.state.selection.main.to
        const insert = imageMarkdown(src)
        view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.paste' })
      },
      resolveImage(token, src) {
        const content = view.state.doc.toString()
        const needle = src === null && content.includes(imageMarkdown(token)) ? imageMarkdown(token) : token
        const changes: { from: number; to: number; insert: string }[] = []
        for (let from = content.indexOf(needle); from >= 0; from = content.indexOf(needle, from + needle.length))
          changes.push({ from, to: from + needle.length, insert: src ?? '' })
        if (!changes.length) return false
        view.dispatch({ changes })
        return true
      },
      focus: () => view.focus(),
      captureView: () => ({ anchor: view.state.selection.main.anchor, head: view.state.selection.main.head, scrollTop: view.scrollDOM.scrollTop,
        scrollRatio: view.scrollDOM.scrollTop / Math.max(1, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight) }),
      restoreView(viewport) {
        const clamp = (pos: number) => Math.min(Math.max(0, pos), view.state.doc.length)
        view.dispatch({ selection: { anchor: clamp(viewport.anchor), head: clamp(viewport.head) } })
        requestAnimationFrame(() => { if (!destroyed) view.scrollDOM.scrollTop = viewport.scrollTop ?? viewport.scrollRatio * Math.max(0, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight) })
      },
      scrollToLine(number) {
        const line = view.state.doc.line(Math.max(1, Math.min(number, view.state.doc.lines)))
        view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) })
      },
      firstVisiblePosition: () => view.lineBlockAtHeight(view.scrollDOM.scrollTop).from,
      scrollToHeading(position) {
        const pos = Math.min(position, view.state.doc.length)
        view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start' }) })
      },
      find(query, caseSensitive, backwards) {
        const searchQuery = new SearchQuery({ search: query, caseSensitive })
        view.dispatch({ effects: setSearchQuery.of(searchQuery) })
        let count = 0
        if (query) {
          const cursor = searchQuery.getCursor(view.state)
          while (!cursor.next().done) count++
          ;(backwards ? findPrevious : findNext)(view)
        }
        return count
      },
      replace(query, replacement, caseSensitive, all) {
        if (!query) return
        view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: query, replace: replacement, caseSensitive })) })
        if (all) replaceAll(view)
        else { replaceNext(view) }
      },
    }
    callbacks.current.onReady(handle)
    return () => { callbacks.current.onDispose(handle.captureView()); callbacks.current.onReady(null); destroyed = true; clearTimeout(settle); if (idle !== undefined) window.cancelIdleCallback(idle); view.destroy() }
  }, [])
  return <div className="source-editor" ref={root} />
}
