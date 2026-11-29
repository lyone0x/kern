import { commandsCtx, editorViewCtx } from '@milkdown/kit/core'
import type { Ctx } from '@milkdown/kit/ctx'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state'
import { closeHistory } from '@milkdown/kit/prose/history'
import { insertTableCommand } from '@milkdown/kit/preset/gfm'
import { requireCurrent } from '../context'
import { emptyProperties, linkInput, type EditorInsertion } from '../insert'
import { canFormat } from './commands'
import { propertyNodeName } from './properties'

export function richInsertion(ctx: Ctx, valid: () => boolean): EditorInsertion {
  const view = ctx.get(editorViewCtx), { selection, schema } = view.state
  const selectedText = view.state.doc.textBetween(selection.from, selection.to, '\n')
  const body = canFormat(view.state)
  const inCell = [selection.$from, selection.$to].some(pos => {
    for (let depth = pos.depth; depth > 0; depth--) if (pos.node(depth).type.spec.tableRole === 'cell' || pos.node(depth).type.spec.tableRole === 'header_cell') return true
    return false
  })
  const can: EditorInsertion['can'] = kind => view.editable && (kind === 'properties' || kind === 'before' || kind === 'after'
    || (body && (!inCell || kind === 'image' || kind === 'link' || kind === 'inlineMath')))
  const revealProperties = () => {
    const element = view.nodeDOM(0)
    if (!(element instanceof HTMLElement)) return
    const start = (view.state.doc.firstChild?.textContent.indexOf('\n') ?? 3) + 1
    element.dispatchEvent(new CustomEvent('kern-properties-reveal', { detail: { anchor: start, head: start } }))
    element.querySelector<HTMLElement>('.cm-content')?.focus()
    element.scrollIntoView({ block: 'nearest' })
  }
  const insertNode = (node: ProseNode) => {
    const tr = closeHistory(view.state.tr).replaceSelectionWith(node)
    let at: number | undefined
    tr.doc.descendants((candidate, pos) => { if (candidate === node) at = pos })
    if (at !== undefined) tr.setSelection(node.isTextblock ? TextSelection.create(tr.doc, at + 1) : NodeSelection.create(tr.doc, at))
    view.dispatch(tr.scrollIntoView()); view.dispatch(closeHistory(view.state.tr))
    return at
  }
  return {
    selectedText,
    can,
    run(kind, link) {
      requireCurrent(valid)
      if (!can(kind)) return
      // Validate while the input retains focus, so invalid links can be corrected.
      const input = kind === 'link' ? linkInput(link) : undefined
      view.focus()
      if (kind === 'properties') {
        if (view.state.doc.firstChild?.type.name !== propertyNodeName) {
          const node = schema.nodes[propertyNodeName].create({ kind: 'yaml' }, schema.text(emptyProperties))
          const tr = closeHistory(view.state.tr).insert(0, node)
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 5)))
          view.dispatch(closeHistory(view.state.tr))
        }
        revealProperties(); return
      }
      if (kind === 'image') return
      if (kind === 'link') {
        const mark = schema.marks.link.create({ href: input!.url })
        const tr = closeHistory(view.state.tr)
        if (!selection.empty && selectedText === input!.text) tr.addMark(selection.from, selection.to, mark)
        else tr.replaceSelectionWith(schema.text(input!.text, [mark]), false)
        view.dispatch(tr.scrollIntoView()); view.dispatch(closeHistory(view.state.tr)); return
      }
      if (kind === 'before' || kind === 'after') {
        const $pos = kind === 'before' ? selection.$from : selection.$to
        let depth = $pos.depth
        while (depth > 1 && !$pos.node(depth - 1).canReplaceWith($pos.index(depth - 1), $pos.index(depth - 1), schema.nodes.paragraph)) depth--
        const at = depth ? (kind === 'before' ? $pos.before(depth) : $pos.after(depth)) : $pos.pos
        const tr = closeHistory(view.state.tr).insert(at, schema.nodes.paragraph.create())
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView()); view.dispatch(closeHistory(view.state.tr)); return
      }
      if (kind === 'table') {
        view.dispatch(closeHistory(view.state.tr))
        ctx.get(commandsCtx).call(insertTableCommand.key, { row: 3, col: 3 })
        view.dispatch(closeHistory(view.state.tr)); return
      }
      const node = kind === 'codeBlock' ? schema.nodes.code_block.create({ language: '' }, selectedText ? schema.text(selectedText) : undefined)
        : kind === 'hr' ? schema.nodes.hr.create()
        : schema.nodes[kind].create({ value: selectedText || 'x' })
      const at = insertNode(node)
      if (at === undefined) return
      const dom = view.nodeDOM(at)
      if (dom instanceof HTMLElement && (kind === 'math' || kind === 'inlineMath')) {
        dom.querySelector<HTMLButtonElement>('[aria-label="编辑公式"]')?.click()
        const input = dom.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="公式原文"]')
        input?.focus(); input?.select()
      }
    },
  }
}
