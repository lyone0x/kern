// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Editor, defaultValueCtx, editorViewCtx, rootCtx, serializerCtx } from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { gfm } from '@milkdown/kit/preset/gfm'
import { history } from '@milkdown/kit/plugin/history'
import { TextSelection } from '@milkdown/kit/prose/state'
import { undo, redo } from '@milkdown/kit/prose/history'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { history as codeHistory, undo as codeUndo } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import { richInsertion } from './rich/insert'
import { sourceInsertion } from './source/insert'
import { documentProperties, propertyNodeName } from './rich/properties'
import { mathExtension } from './rich/math'
import type { InsertKind } from './insert'
import { insertionMarkdown } from './source/insertMarkdown'

const cleanup: (() => void | Promise<void>)[] = []
beforeEach(() => { vi.spyOn(window, 'scrollBy').mockImplementation(() => {}); Element.prototype.scrollIntoView = vi.fn() })
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); vi.restoreAllMocks(); document.body.replaceChildren() })
async function rich(content: string) {
  const root = document.createElement('div'); document.body.append(root)
  const editor = Editor.make().config(ctx => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, content) }).use(commonmark).use(gfm).use(history).use(documentProperties).use(mathExtension)
  await editor.create(); cleanup.push(async () => { await editor.destroy() })
  const view = editor.action(ctx => ctx.get(editorViewCtx))
  vi.spyOn(view, 'coordsAtPos').mockReturnValue({ left: 0, top: 0, right: 0, bottom: 1 })
  return { view, insert: () => editor.action(ctx => richInsertion(ctx, () => true)), content: () => editor.action(ctx => ctx.get(serializerCtx)(view.state.doc)) }
}
function source(content: string) {
  const parent = document.createElement('div'); document.body.append(parent)
  const view = new EditorView({ parent, state: EditorState.create({ doc: content, extensions: [codeHistory(), markdown()] }) })
  cleanup.push(() => view.destroy()); return view
}

describe('insert content with the owning document model', () => {
  it('creates properties without changing the original body and reveals existing TOML', async () => {
    for (const body of ['# Body\n\nodd   spacing\n\n\n', '---\n\nOrdinary prose\n']) {
      const { view, insert, content } = await rich(body)
      insert().run('properties')
      expect(content()).toBe('---\n\n---\n\n' + body)
      expect(view.state.doc.firstChild?.type.name).toBe(propertyNodeName)
      undo(view.state, view.dispatch); expect(content()).toBe(body)
      redo(view.state, view.dispatch); const once = content(); insert().run('properties'); expect(content()).toBe(once)
    }
    const toml = '+++\nz = "last"\n+++\n\n# Body\n'
    const { content, insert } = await rich(toml)
    insert().run('properties'); expect(content()).toBe(toml)
  })
  it.each(['table', 'codeBlock', 'math', 'inlineMath', 'hr', 'before', 'after'] as InsertKind[])('inserts %s in preview and restores the original with undo', async kind => {
    const original = '# Heading\n\nbody\n'
    const { view, insert, content } = await rich(original)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)))
    insert().run(kind)
    expect(view.state.doc.check()).toBeUndefined()
    const nodeType = ({ table: 'table', codeBlock: 'code_block', math: 'math', inlineMath: 'inlineMath', hr: 'hr', before: 'paragraph', after: 'paragraph' })[kind as Exclude<InsertKind, 'link' | 'image' | 'properties'>]
    let count = 0; view.state.doc.descendants(node => { if (node.type.name === nodeType) count++ })
    expect(count).toBeGreaterThan(kind === 'before' || kind === 'after' ? 1 : 0)
    undo(view.state, view.dispatch); expect(content()).toBe(original)
  })
  it('inserts adjacent paragraphs outside a table without changing its cells', async () => {
    const original = '| A | B |\n| - | - |\n| c | d |\n'
    const { view, insert, content } = await rich(original)
    let cell = 0
    view.state.doc.descendants((node, pos) => { if (!cell && node.type.name === 'paragraph') cell = pos + 1 })
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cell)))
    expect(insert().can('table')).toBe(false); expect(insert().can('codeBlock')).toBe(false)
    insert().run('after'); view.state.doc.check()
    expect(view.state.doc.child(0).type.name).toBe('table')
    expect(view.state.doc.lastChild?.type.name).toBe('paragraph')
    expect(view.state.doc.child(0).textContent).toBe('ABcd')
    undo(view.state, view.dispatch); expect(content()).toBe(original)
  })
  it('escapes link labels and destinations with the standard Markdown serializer', async () => {
    const link = { text: '中文 [label] *x*', url: './文件 夹/页(一).md?x=1&y=2' }
    const fragment = insertionMarkdown('link', '', link)
    const ast = unified().use(remarkParse).parse(fragment)
    const paragraph = ast.children[0]
    expect(paragraph.type).toBe('paragraph')
    if (paragraph.type !== 'paragraph') throw Error('not paragraph')
    expect(paragraph.children[0]).toMatchObject({ type: 'link', url: link.url, children: [{ type: 'text', value: link.text }] })
    const { view, insert, content } = await rich('body\n')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 5)))
    insert().run('link', link); expect(content().trim()).toBe(fragment)
    expect(() => insert().run('link', { text: 'x', url: 'javascript:alert(1)' })).toThrow('仅支持')
  })
  it('keeps source surroundings byte-identical and selects inserted content', () => {
    const original = '# Heading\n\noriginal\n'
    for (const kind of ['table', 'codeBlock', 'math', 'inlineMath', 'hr', 'before', 'after', 'properties'] as InsertKind[]) {
      const view = source(original)
      view.dispatch({ selection: { anchor: original.length - 1 } })
      sourceInsertion(view, () => true).run(kind)
      const result = view.state.doc.toString()
      if (kind === 'before') expect(result).toBe('# Heading\n\n\n\noriginal\n')
      else expect(result).toContain('# Heading\n\noriginal')
      if (kind === 'codeBlock') {
        view.dispatch({ changes: { from: view.state.selection.main.from, insert: 'typed' } })
        const parsed = unified().use(remarkParse).parse(view.state.doc.toString())
        expect(parsed.children.some(node => node.type === 'code' && node.value === 'typed')).toBe(true)
        codeUndo(view)
      }
      codeUndo(view); expect(view.state.doc.toString()).toBe(original)
    }
  })
  it('waits for deferred source parsing before offering body insertions', () => {
    const content = '```js\ncode\n```\n\nbody\n'
    const parent = document.createElement('div'); document.body.append(parent)
    const language = new Compartment()
    const view = new EditorView({ parent, state: EditorState.create({ doc: content, extensions: [codeHistory(), language.of([])] }) })
    cleanup.push(() => view.destroy())
    view.dispatch({ selection: { anchor: content.indexOf('code') + 1 } })
    const pending = sourceInsertion(view, () => true)
    expect(pending.can('table')).toBe(false)
    pending.run('table'); expect(view.state.doc.toString()).toBe(content)
    view.dispatch({ effects: language.reconfigure(markdown()) })
    expect(sourceInsertion(view, () => true).can('table')).toBe(false)
    view.dispatch({ selection: { anchor: content.indexOf('body') + 1 } })
    expect(sourceInsertion(view, () => true).can('table')).toBe(true)
  })
  it('does not insert body markup into source code fences or property blocks', () => {
    for (const content of ['```js\ncode\n```\n', '---\ntitle: demo\n---\n\nbody\n']) {
      const view = source(content); view.dispatch({ selection: { anchor: content.indexOf('\n') + 2 } })
      const insert = sourceInsertion(view, () => true)
      expect(insert.can('table')).toBe(false); expect(insert.can('link')).toBe(false)
      insert.run('table'); expect(view.state.doc.toString()).toBe(content)
    }
  })
})
