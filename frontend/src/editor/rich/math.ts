import remarkMath from 'remark-math'
import { $nodeSchema, $remark, $view } from '@milkdown/kit/utils'
import type { NodeViewConstructor } from '@milkdown/kit/prose/view'

// remark-math owns both the delimiter grammar and Markdown serialization.
const remark = $remark('kernMath', () => remarkMath, {})
function formula(kind: 'math' | 'inlineMath') {
  const inline = kind === 'inlineMath'
  const schema = $nodeSchema(kind, () => ({
    group: inline ? 'inline' : 'block', inline, atom: true,
    attrs: { value: { default: '' }, meta: { default: null } },
    toDOM: node => [inline ? 'span' : 'div', { 'data-kern-math': kind }, node.attrs.value],
    parseDOM: [{ tag: `[data-kern-math="${kind}"]`, getAttrs: dom => ({ value: dom.textContent ?? '' }) }],
    parseMarkdown: { match: node => node.type === kind, runner: (state, node, type) => {
      state.addNode(type, { value: node.value, meta: node.meta ?? null })
    } },
    toMarkdown: { match: node => node.type.name === kind, runner: (state, node) => {
      state.addNode(kind, undefined, node.attrs.value, inline ? undefined : { meta: node.attrs.meta })
    } },
  }))
  const view = $view(schema.node, (): NodeViewConstructor => (initial, editor, getPos) => {
    let node = initial
    let disposed = false
    const dom = document.createElement(inline ? 'span' : 'div')
    dom.className = `kern-formula ${inline ? 'inline' : 'block'}`
    dom.contentEditable = 'false'
    const preview = document.createElement('button')
    preview.type = 'button'; preview.title = '编辑公式'; preview.setAttribute('aria-label', '编辑公式')
    const input = document.createElement(inline ? 'input' : 'textarea')
    input.hidden = true; input.spellcheck = false; input.setAttribute('aria-label', '公式原文')
    dom.append(preview, input)
    function render() {
      const value: string = node.attrs.value
      preview.textContent = value || '空公式'
      void Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([{ default: katex }]) => {
        if (disposed || value !== node.attrs.value || !value) return
        try { katex.render(value, preview, { displayMode: !inline, trust: false, throwOnError: true, maxExpand: 500, maxSize: 25 }) }
        catch { preview.textContent = value; preview.title = '公式无法显示，点击编辑原文' }
      }).catch(() => { if (!disposed) preview.title = '公式未能加载，点击编辑原文' })
    }
    preview.onclick = () => { if (!editor.editable) return; input.value = node.attrs.value; input.hidden = false; preview.hidden = true; input.focus() }
    input.oninput = () => {
      const pos = getPos(); if (pos == null || disposed) return
      editor.dispatch(editor.state.tr.setNodeMarkup(pos, node.type, { ...node.attrs, value: input.value }))
    }
    input.onblur = () => { input.hidden = true; preview.hidden = false }
    input.addEventListener('keydown', e => {
      const event = e as KeyboardEvent
      if (!event.isComposing && (event.key === 'Escape' || (inline && event.key === 'Enter'))) { event.preventDefault(); editor.focus() }
    })
    render()
    return { dom, stopEvent: () => true, ignoreMutation: () => true, update(next) {
      if (next.type !== node.type) return false
      node = next; if (input.value !== next.attrs.value) input.value = next.attrs.value
      preview.title = '编辑公式'; render(); return true
    }, destroy() { disposed = true } }
  })
  return [...schema, view]
}
export const mathExtension = [...remark, ...formula('inlineMath'), ...formula('math')]
