import { EditorView } from '@codemirror/view'
import { isolateHistory } from '@codemirror/commands'
import { syntaxTree, syntaxTreeAvailable } from '@codemirror/language'
import { splitProperties } from '../documentProperties'
import { requireCurrent } from '../context'
import { emptyProperties, type EditorInsertion } from '../insert'
import { insertionMarkdown } from './insertMarkdown'

export function sourceInsertion(view: EditorView, valid: () => boolean): EditorInsertion {
  const range = view.state.selection.main
  const content = view.state.doc.toString(), properties = splitProperties(content)
  const inProperties = !!properties && range.from < properties.raw.length
  const inCode = (pos: number) => {
    for (let node = syntaxTree(view.state).resolveInner(pos, 1); node; node = node.parent!)
      if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'InlineCode') return true
    return false
  }
  // A deferred or incomplete tree cannot establish whether the selection is
  // inside code. Keep plain editing available, but do not guess body context.
  const allowed = syntaxTreeAvailable(view.state, range.to) && !inProperties && !inCode(range.from) && !inCode(range.to)
  const selectedText = view.state.sliceDoc(range.from, range.to)
  const can: EditorInsertion['can'] = kind => !view.state.readOnly && view.state.facet(EditorView.editable) && (kind === 'properties' || allowed)
  const insert = (from: number, to: number, text: string, anchor: number, head = anchor) => {
    view.focus()
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor, head }, annotations: isolateHistory.of('full'), userEvent: 'input', scrollIntoView: true })
  }
  return {
    selectedText,
    can,
    run(kind, link) {
      requireCurrent(valid)
      if (!can(kind)) return
      if (kind === 'properties') {
        if (properties) {
          const start = properties.raw.indexOf('\n') + 1
          view.focus(); view.dispatch({ selection: { anchor: start }, effects: EditorView.scrollIntoView(start, { y: 'start' }) })
        } else insert(0, 0, emptyProperties, 4)
        return
      }
      if (!allowed) return
      if (kind === 'image') { view.focus(); return }
      if (kind === 'before' || kind === 'after') {
        const at = kind === 'before' ? view.state.doc.lineAt(range.from).from : view.state.doc.lineAt(range.to).to
        insert(at, at, '\n\n', at + (kind === 'before' ? 0 : 2)); return
      }
      const fragment = insertionMarkdown(kind, selectedText, link)
      const inline = kind === 'link' || kind === 'inlineMath'
      const prefix = inline || range.from === 0 ? '' : content.slice(0, range.from).endsWith('\n\n') ? '' : '\n\n'
      const suffix = inline ? '' : content.slice(range.to).startsWith('\n\n') ? '' : '\n\n'
      const text = prefix + fragment + suffix
      const start = range.from + prefix.length
      let anchor = start + fragment.length, head = anchor
      if (kind === 'codeBlock' || kind === 'math') { anchor = start + fragment.indexOf('\n') + 1; head = anchor + (selectedText.length || (kind === 'math' ? 1 : 0)) }
      if (kind === 'inlineMath') { const fence = /^\$+ ?/.exec(fragment)![0].length; anchor = start + fence; head = anchor + (selectedText.length || 1) }
      if (kind === 'table') anchor = head = start + 2
      insert(range.from, range.to, text, anchor, head)
    },
  }
}
