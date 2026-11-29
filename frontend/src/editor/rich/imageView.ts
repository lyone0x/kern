import type { Node } from '@milkdown/kit/prose/model'
import type { NodeView } from '@milkdown/kit/prose/view'
import type { SelectedImage } from './ImagePathPopover'
import { imageURL } from '../imageUtils'

/** A NodeView changes display URLs only; Markdown keeps its portable relative src. */
export function imageView(initial: Node, path: () => string | null, inspect: (image: SelectedImage) => void, dismiss: (element: HTMLElement) => void): NodeView {
  const dom = document.createElement('span')
  dom.className = 'kern-image'
  dom.contentEditable = 'false'
  dom.tabIndex = 0
  dom.setAttribute('role', 'button')
  dom.setAttribute('aria-label', '查看图片路径')
  dom.setAttribute('aria-haspopup', 'dialog')
  dom.dataset.popoverAnchor = 'image-path'
  dom.dataset.imageId = crypto.randomUUID()
  const image = document.createElement('img')
  const fallback = document.createElement('span')
  fallback.className = 'image-fallback'
  dom.append(image, fallback)
  let current = initial
  const show = () => {
    if (String(current.attrs.src).startsWith('kern-import-')) return
    inspect({ element: dom, reference: String(current.attrs.src), documentPath: path(), unavailable: image.hidden === true })
  }
  dom.addEventListener('click', show)
  dom.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault(); event.stopPropagation(); show()
  })
  const render = () => {
    const src = String(current.attrs.src)
    const pending = src.startsWith('kern-import-')
    const url = imageURL(src, path())
    fallback.textContent = pending ? '正在保存图片…' : src || '图片路径为空'
    fallback.title = fallback.textContent
    fallback.setAttribute('aria-label', pending ? '正在保存图片' : `图片无法加载：${src}`)
    dom.dataset.source = src
    image.alt = String(current.attrs.alt || '')
    image.title = String(current.attrs.title || '')
    image.hidden = true
    fallback.hidden = false
    image.onload = () => { image.hidden = false; fallback.hidden = true }
    image.onerror = () => { image.hidden = true; fallback.hidden = false }
    if (url) image.src = url
    else image.removeAttribute('src')
  }
  render()
  const refresh = () => {
    render()
    if (image.getAttribute('src')?.startsWith('/__kern_asset__?')) image.src += `&refresh=${Date.now()}`
  }
  dom.addEventListener('kern-image-refresh', refresh)
  return {
    dom,
    selectNode() { dom.classList.add('ProseMirror-selectednode'); show() },
    deselectNode() { dom.classList.remove('ProseMirror-selectednode') },
    stopEvent: event => event instanceof KeyboardEvent && event.target === dom && (event.key === 'Enter' || event.key === ' '),
    update(node) {
      if (node.type !== current.type) return false
      if (node.attrs.src !== current.attrs.src) dismiss(dom)
      current = node; render(); return true
    },
    ignoreMutation: () => true,
    destroy() { dismiss(dom); dom.removeEventListener('kern-image-refresh', refresh); image.onload = null; image.onerror = null },
  }
}
