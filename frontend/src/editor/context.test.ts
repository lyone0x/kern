// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor, defaultValueCtx, editorViewCtx, rootCtx, serializerCtx } from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { gfm } from '@milkdown/kit/preset/gfm'
import { history } from '@milkdown/kit/plugin/history'
import { TextSelection } from '@milkdown/kit/prose/state'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { history as codeHistory } from '@codemirror/commands'
import { richContext } from './rich/context'
import { codeContext } from './source/context'
import { documentProperties } from './rich/properties'

const cleanup: (() => void | Promise<void>)[] = []
beforeEach(() => { vi.spyOn(window, 'scrollBy').mockImplementation(() => {}) })
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); vi.restoreAllMocks(); document.body.replaceChildren() })
async function rich(markdown: string) {
  const root = document.createElement('div'); document.body.append(root)
  const editor = Editor.make().config(ctx => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, markdown) }).use(commonmark).use(gfm).use(history).use(documentProperties)
  await editor.create(); cleanup.push(async () => { await editor.destroy() })
  const view = editor.action(ctx => ctx.get(editorViewCtx))
  vi.spyOn(view, 'coordsAtPos').mockReturnValue({ left: 0, top: 0, right: 0, bottom: 1 })
  return { view, menu: () => editor.action(ctx => richContext(ctx, view.dom))!, content: () => editor.action(ctx => ctx.get(serializerCtx)(view.state.doc)) }
}
function code(content = 'original') {
  const parent = document.createElement('div'); document.body.append(parent)
  const view = new EditorView({ parent, state: EditorState.create({ doc: content, extensions: [codeHistory()] }) })
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(null)
  cleanup.push(() => view.destroy())
  return view
}

describe('context menu commands use the owning editor', () => {
  it('formats the rich selection and uses the same undo history', async () => {
    const { view, menu, content } = await rich('alpha beta\n')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)))
    const context = menu()
    expect(context.can('undo')).toBe(false)
    await context.run('bold')
    expect(content()).toBe('**alpha** beta\n')
    expect(view.state.selection.from).toBe(1)
    expect(view.state.selection.to).toBe(6)
    await menu().run('undo'); expect(content()).toBe('alpha beta\n')
    await menu().run('redo'); expect(content()).toBe('**alpha** beta\n')
  })
  it('indents only the current ordinary paragraph and round-trips it through Markdown', async () => {
    const first = await rich('Before\n\n正文\n\nAfter\n')
    first.view.dispatch(first.view.state.tr.setSelection(TextSelection.create(first.view.state.doc, 10)))
    await first.menu().run('indentFirstLine')
    const saved = first.content()
    const second = await rich(saved)
    expect(second.view.state.doc.child(1).textContent).toBe('\u3000\u3000正文')
    expect(second.view.state.doc.child(1).type.name).toBe('paragraph')
    second.view.dispatch(second.view.state.tr.setSelection(TextSelection.create(second.view.state.doc, 10)))
    expect(second.menu().can('indentFirstLine')).toBe(false)
    await second.menu().run('outdentFirstLine')
    expect(second.content()).toBe('Before\n\n正文\n\nAfter\n')
    await second.menu().run('undo'); expect(second.content()).toBe(saved)
  })
  it('does not mistake spaces after an inline image for a removable paragraph prefix', async () => {
    const { view, menu } = await rich('![封面](image.png)\u3000\u3000正文\n')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 5)))
    const original = view.state.doc
    expect(menu().can('outdentFirstLine')).toBe(false)
    await menu().run('outdentFirstLine')
    expect(view.state.doc.eq(original)).toBe(true)
  })
  it('never offers body formatting for code or document properties', async () => {
    for (const markdown of ['```js\nconst x = 1\n```\n', '---\ntitle: keep\n---\n\nbody\n']) {
      const { view, menu } = await rich(markdown)
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 5)))
      const context = menu(); expect(context.formatting).toBe(false)
      expect(context.can('bold')).toBe(false); expect(context.can('heading1')).toBe(false)
    }
    const view = code(); expect(codeContext(view)!.formatting).toBe(false)
  })
  it('retains rich content if the clipboard rejects cut', async () => {
    const { view, menu, content } = await rich('alpha beta\n')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)))
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText: vi.fn().mockRejectedValue(new Error('denied')) } as unknown as Clipboard)
    await expect(menu().run('cut')).rejects.toThrow('无法写入剪贴板')
    expect(content()).toBe('alpha beta\n')
  })
  it('does not cut after the user moves focus to another control', async () => {
    const { view, menu, content } = await rich('alpha beta\n')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)))
    let finish!: () => void
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText: () => new Promise<void>(resolve => { finish = resolve }) } as unknown as Clipboard)
    const pending = menu().run('cut')
    const input = document.createElement('input'); document.body.append(input); input.focus()
    finish(); await expect(pending).rejects.toThrow('编辑位置已改变')
    expect(content()).toBe('alpha beta\n'); expect(document.activeElement).toBe(input)
  })
  it('does not delete later typing when a clipboard cut finishes late', async () => {
    for (const kind of ['rich', 'code']) {
      let finish!: () => void
      vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText: () => new Promise<void>(resolve => { finish = resolve }) } as unknown as Clipboard)
      if (kind === 'rich') {
        const { view, menu, content } = await rich('alpha beta\n')
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)))
        const result = menu().run('cut')
        view.dispatch(view.state.tr.insertText('new ', 1))
        finish(); await expect(result).rejects.toThrow('编辑位置已改变')
        expect(content()).toBe('new alpha beta\n')
      } else {
        const view = code('alpha beta'); view.dispatch({ selection: { anchor: 0, head: 5 } })
        const result = codeContext(view)!.run('cut')
        view.dispatch({ changes: { from: 0, insert: 'new ' } })
        finish(); await expect(result).rejects.toThrow('编辑位置已改变')
        expect(view.state.doc.toString()).toBe('new alpha beta')
      }
    }
  })
})

// jsdom has no OS clipboard; only this I/O boundary is replaced.
Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => ({ writeText: async () => {} }) })
