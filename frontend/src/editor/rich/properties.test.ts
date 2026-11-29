// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { Editor, defaultValueCtx, editorViewCtx, parserCtx, rootCtx, serializerCtx } from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { history } from '@milkdown/kit/plugin/history'
import { undo, redo, closeHistory } from '@milkdown/kit/prose/history'
import { documentProperties } from './properties'

const editors: Editor[] = []
afterEach(async () => { for (const editor of editors.splice(0)) await editor.destroy(); document.body.replaceChildren() })
async function open(content: string) {
  const root = document.createElement('div'); document.body.appendChild(root)
  const editor = Editor.make().config(ctx => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, content) })
    .use(commonmark).use(history).use(documentProperties)
  editors.push(editor); await editor.create()
  return { editor, view: editor.action(ctx => ctx.get(editorViewCtx)), markdown: () => editor.action(ctx => ctx.get(serializerCtx)(ctx.get(editorViewCtx).state.doc)) }
}

describe('properties in the rich document', () => {
  it('adds separation only when a body is entered after an empty header without a final newline', async () => {
    const { view, markdown } = await open('---\n---')
    expect(markdown()).toBe('---\n---')
    view.dispatch(view.state.tr.insertText('Body', view.state.doc.content.size - 1))
    expect(markdown()).toBe('---\n---\n\nBody\n')
    undo(view.state, view.dispatch)
    expect(markdown()).toBe('---\n---')
  })
  it('clipboard parsing cannot replace the original document source', async () => {
    const raw = '---\ntitle: Demo\n---\n\n'
    const body = '#  Body\n\noriginal\n\n'
    const { editor, view, markdown } = await open(raw + body)
    editor.action(ctx => ctx.get(parserCtx)('+++\ntitle = "Clipboard"\n+++\n\n# Different\n'))
    view.dispatch(view.state.tr.insertText('New', raw.indexOf('Demo') + 1, raw.indexOf('Demo') + 5))
    expect(markdown()).toBe(raw.replace('Demo', 'New') + body)
  })
  it('removing and restoring properties uses the same undo history as body edits', async () => {
    const raw = '---\ntitle: Demo\n---\n\n'
    const body = '#  Body\n\noriginal\n\n'
    const { view, markdown } = await open(raw + body)
    view.dispatch(view.state.tr.delete(0, view.state.doc.firstChild!.nodeSize))
    expect(markdown()).toBe(body)
    undo(view.state, view.dispatch)
    expect(markdown()).toBe(raw + body)
  })
  it('retains a missing closing boundary and can repair it without discarding text', async () => {
    const raw = '---\ntitle: Demo\n# Do not guess a body\n'
    const { view, markdown } = await open(raw)
    expect(document.querySelector('.properties-message')?.textContent).toContain('缺少结束分隔符')
    expect(markdown()).toBe(raw)
    view.dispatch(view.state.tr.insertText('---\n', view.state.doc.firstChild!.nodeSize - 1))
    expect(markdown()).toBe(raw + '---\n')
    expect(document.querySelector('.properties-message')?.textContent).toBe('')
  })
  it('retains raw properties while editing the body and restores the original text on undo', async () => {
    const raw = '--- \n# comment\nz: "last"\na: 1\n---\t\n\n\n'
    const body = '# Body\n\nold\n'
    const { view, markdown } = await open(raw + body)
    expect(document.querySelector('.properties-toggle')?.getAttribute('aria-expanded')).toBe('false')
    const pos = view.state.doc.content.size - 1
    view.dispatch(view.state.tr.insertText(' changed', pos))
    expect(markdown()).toBe(raw + '# Body\n\nold changed\n')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(markdown()).toBe(raw + body)
    expect(redo(view.state, view.dispatch)).toBe(true)
    expect(markdown()).toContain('old changed')
  })
  it('keeps body source byte-for-byte when only properties change', async () => {
    const raw = '+++\ntitle = "Old"\n+++\n\n'
    const body = '# Body\n\n* list\n\n[ref]: https://example.com\n'
    const { view, markdown } = await open(raw + body)
    const at = raw.indexOf('Old') + 1
    view.dispatch(closeHistory(view.state.tr.insertText('New', at, at + 3)))
    expect(markdown()).toBe(raw.replace('Old', 'New') + body)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(markdown()).toBe(raw + body)
  })
  it('restores original body formatting after body edits are undone', async () => {
    const raw = '---\ntitle: Demo\n---\n\n'
    const body = '##  Title\n\n*   item\n\n'
    const { view, markdown } = await open(raw + body)
    expect(markdown()).toBe(raw + body)
    view.dispatch(view.state.tr.insertText('x', view.state.doc.content.size - 3))
    markdown()
    undo(view.state, view.dispatch)
    expect(markdown()).toBe(raw + body)
  })
})
