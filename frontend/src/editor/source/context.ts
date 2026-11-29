import { EditorView } from '@codemirror/view'
import { EditorSelection } from '@codemirror/state'
import { sourceInsertion } from './insert'
import { undo, redo, undoDepth, redoDepth, selectAll, isolateHistory } from '@codemirror/commands'
import { ownsEditingFocus, readClipboard, requireCurrent, writeClipboard, type EditCommand, type EditorContext } from '../context'

export function codeContext(view: EditorView, point?: { x: number; y: number }, history?: {
  can(command: 'undo' | 'redo'): boolean
  run(command: 'undo' | 'redo'): void
  isolate(): void
}): EditorContext | null {
  if (view.composing || !view.contentDOM.isConnected) return null
  if (point) {
    const position = view.posAtCoords(point)
    if (position === null) return null
    if (!view.state.selection.ranges.some(range => !range.empty && position >= range.from && position <= range.to))
      view.dispatch({ selection: { anchor: position } })
  }
  view.focus()
  const selection = view.state.selection, doc = view.state.doc
  const valid = () => view.contentDOM.isConnected && !view.composing && view.state.doc === doc && view.state.selection.eq(selection)
  const coords = view.coordsAtPos(selection.main.head) ?? view.contentDOM.getBoundingClientRect()
  const editable = () => !view.state.readOnly && view.state.facet(EditorView.editable)
  const can = (command: EditCommand) => {
    if (command === 'copy') return selection.ranges.some(range => !range.empty)
    if (command === 'cut') return editable() && selection.ranges.some(range => !range.empty)
    if (command === 'paste') return editable()
    if (command === 'selectAll') return true
    if (command === 'undo' || command === 'redo') return editable() && (history ? history.can(command) : (command === 'undo' ? undoDepth(view.state) : redoDepth(view.state)) > 0)
    return false
  }
  return {
    anchor: view.contentDOM, point: point ?? { x: coords.left, y: coords.bottom }, formatting: false, can,
    insertion: history ? undefined : sourceInsertion(view, valid),
    async run(command) {
      requireCurrent(valid)
      if (!can(command)) return
      if (command === 'copy' || command === 'cut') {
        const text = selection.ranges.map(range => view.state.sliceDoc(range.from, range.to)).join('\n')
        await writeClipboard(text)
        if (command === 'copy') return
        requireCurrent(() => valid() && ownsEditingFocus(view.contentDOM)); view.focus(); history?.isolate()
        view.dispatch({ ...view.state.changeByRange(range => ({ changes: { from: range.from, to: range.to }, range: EditorSelection.cursor(range.from) })), annotations: isolateHistory.of('full'), userEvent: 'delete.cut' })
        history?.isolate()
      } else if (command === 'paste') {
        const data = await readClipboard(); requireCurrent(() => valid() && ownsEditingFocus(view.contentDOM))
        if (history) {
          // An embedded code/property editor accepts raw text, not body images.
          const text = data.getData('text/plain')
          if (!text) throw new Error('剪贴板中没有可粘贴的文本。')
          view.focus(); history.isolate()
          view.dispatch({ ...view.state.replaceSelection(text), userEvent: 'input.paste', scrollIntoView: true })
          history.isolate()
        } else {
          if (!data.files.length && !data.getData('text/plain')) throw new Error('剪贴板中没有可粘贴的文本或图片。')
          view.focus()
          view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        }
      } else {
        view.focus()
        if (command === 'selectAll') selectAll(view)
        else if (command === 'undo' || command === 'redo') {
          if (history) history.run(command)
          else (command === 'undo' ? undo : redo)(view)
        }
      }
    },
  }
}
