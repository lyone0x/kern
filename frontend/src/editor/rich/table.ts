import { tableSchema, addRowAfterCommand, addColAfterCommand } from '@milkdown/kit/preset/gfm'
import { $view, callCommand } from '@milkdown/kit/utils'
import { TableView, deleteColumn, deleteRow, selectedRect } from '@milkdown/kit/prose/tables'
import { TextSelection } from '@milkdown/kit/prose/state'
import type { NodeViewConstructor } from '@milkdown/kit/prose/view'

// Keep ProseMirror's cell DOM and selection machinery. The controls are not
// document content and are never passed through the Markdown serializer.
export const tableTools = $view(tableSchema.node, (ctx): NodeViewConstructor => (node, view) => {
  const table = new TableView(node, 60)
  const bar = document.createElement('div'); bar.className = 'kern-table-tools'; bar.contentEditable = 'false'
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', '表格操作')
  table.dom.classList.add('kern-table'); table.dom.prepend(bar)
  let hovered: HTMLTableCellElement | null = null
  table.table.onpointerover = e => { hovered = (e.target as Element).closest('td,th') }
  bar.onpointerdown = event => { if (event.button === 0) event.preventDefault() }
  function target(mouse: boolean) {
    const active = view.domAtPos(view.state.selection.from).node
    const selected = (active instanceof Element ? active : active.parentElement)?.closest('td,th')
    const cell = (mouse && hovered?.isConnected ? hovered : null) ?? (selected && table.table.contains(selected) ? selected : table.table.rows[0]?.cells[0])
    if (!cell) return false
    const pos = view.posAtDOM(cell, 0)
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))))
    return true
  }
  const options = ['下方加行', '右侧加列', '删除行', '删除列', '列左对齐', '列居中', '列右对齐']
  for (const [i, label] of options.entries()) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label
    button.onclick = event => {
      if (!target(event.detail !== 0)) return
      const rect = selectedRect(view.state)
      if (i === 0) callCommand(addRowAfterCommand.key)(ctx)
      else if (i === 1) callCommand(addColAfterCommand.key)(ctx)
      else if (i === 2 && rect.top > 0 && rect.map.height > 2) deleteRow(view.state, view.dispatch)
      else if (i === 3 && rect.map.width > 1) deleteColumn(view.state, view.dispatch)
      else if (i >= 4) {
        const pos = rect.tableStart + rect.map.map[rect.left], header = view.state.doc.nodeAt(pos)!
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...header.attrs, alignment: ['left', 'center', 'right'][i - 4] }))
      }
      view.focus()
    }
    bar.append(button)
  }
  return { dom: table.dom, contentDOM: table.contentDOM, update: next => table.update(next),
    ignoreMutation: m => bar.contains(m.target) || table.ignoreMutation(m), stopEvent: e => bar.contains(e.target as Node) }
})
