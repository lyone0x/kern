import { editorViewCtx } from '@milkdown/kit/core'
import type { Ctx } from '@milkdown/kit/ctx'
import { TextSelection, NodeSelection } from '@milkdown/kit/prose/state'
import { undo, redo, undoDepth, redoDepth, closeHistory } from '@milkdown/kit/prose/history'
import { selectAll } from '@milkdown/kit/prose/commands'
import { EditorView as CodeMirror } from '@codemirror/view'
import { codeContext } from '../source/context'
import { ownsEditingFocus, readClipboard, requireCurrent, writeClipboard, type EditCommand, type EditorContext } from '../context'
import { canFormat, richCommand } from './commands'
import { richInsertion } from './insert'

export function richContext(ctx: Ctx, target: HTMLElement, point?: { x: number; y: number }): EditorContext | null {
  const view = ctx.get(editorViewCtx)
  if (view.composing || view.isDestroyed || target.closest('input,textarea,select,button')) return null
  const cmRoot = target.closest<HTMLElement>('.cm-editor')
  const cm = cmRoot ? CodeMirror.findFromDOM(cmRoot) : null
  if (cm) return codeContext(cm, point, {
    can: command => (command === 'undo' ? undoDepth(view.state) : redoDepth(view.state)) > 0,
    run: command => { (command === 'undo' ? undo : redo)(view.state, view.dispatch); cm.focus() },
    isolate: () => view.dispatch(closeHistory(view.state.tr)),
  })
  if (!target.closest('.ProseMirror')) return null
  if (point) {
    const found = view.posAtCoords({ left: point.x, top: point.y })
    if (!found) return null
    const selection = view.state.selection
    if (selection.empty || found.pos < selection.from || found.pos > selection.to) {
      const image = target.closest<HTMLElement>('.kern-image')
      const at = image ? view.posAtDOM(image, 0) : found.pos
      const node = view.state.doc.nodeAt(at)
      const selected = image && node && NodeSelection.isSelectable(node) ? NodeSelection.create(view.state.doc, at)
        : TextSelection.near(view.state.doc.resolve(found.pos))
      view.dispatch(view.state.tr.setSelection(selected))
    }
  }
  view.focus()
  const selection = view.state.selection, doc = view.state.doc
  const valid = () => !view.isDestroyed && view.dom.isConnected && !view.composing && view.state.doc === doc && view.state.selection.eq(selection)
  const formatting = canFormat(view.state)
  const coords = view.coordsAtPos(selection.head)
  const can = (command: EditCommand) => {
    if (command === 'copy') return !selection.empty
    if (command === 'cut') return view.editable && !selection.empty
    if (command === 'paste') return view.editable
    if (command === 'selectAll') return true
    if (command === 'undo' || command === 'redo') return view.editable && (command === 'undo' ? undoDepth(view.state) : redoDepth(view.state)) > 0
    return view.editable && formatting && richCommand(ctx, command)(view.state, undefined, view)
  }
  return {
    anchor: view.dom, point: point ?? { x: coords.left, y: coords.bottom }, formatting, can, insertion: richInsertion(ctx, valid),
    async run(command) {
      requireCurrent(valid)
      if (!can(command)) return
      if (command === 'copy' || command === 'cut') {
        const { text, dom } = view.serializeForClipboard(selection.content())
        await writeClipboard(text, dom.innerHTML)
        if (command === 'copy') return
        requireCurrent(() => valid() && ownsEditingFocus(view.dom)); view.focus(); view.dispatch(closeHistory(view.state.tr).deleteSelection().scrollIntoView())
        view.dispatch(closeHistory(view.state.tr))
      } else if (command === 'paste') {
        const data = await readClipboard(); requireCurrent(() => valid() && ownsEditingFocus(view.dom))
        if (!data.files.length && !data.getData('text/plain') && !data.getData('text/html')) throw new Error('剪贴板中没有可粘贴的内容。')
        view.focus(); view.dispatch(closeHistory(view.state.tr))
        view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        view.dispatch(closeHistory(view.state.tr))
      } else {
        view.focus()
        if (command === 'selectAll') selectAll(view.state, view.dispatch)
        else if (command === 'undo' || command === 'redo') (command === 'undo' ? undo : redo)(view.state, view.dispatch)
        else richCommand(ctx, command)(view.state, view.dispatch, view)
      }
    },
  }
}
