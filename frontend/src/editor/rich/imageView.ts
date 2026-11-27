import type { Node } from '@milkdown/kit/prose/model'
import type { NodeView } from '@milkdown/kit/prose/view'
import { imageURL } from '../imageUtils'

/** A NodeView changes display URLs only; Markdown keeps its portable relative src. */
export function imageView(initial: Node, path: () => string | null): NodeView {
  const dom = document.createElement('span')
  dom.className = 'kern-image'
  dom.contentEditable = 'false'
  const image = document.createElement('img')
  const fallback = document.createElement('span')
  fallback.className = 'image-fallback'
  dom.append(image, fallback)
  let current = initial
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
  dom.addEventListener('kern-image-refresh', render)
  return { dom, update(node) { if (node.type !== current.type) return false; current = node; render(); return true },
    ignoreMutation: () => true, destroy() { dom.removeEventListener('kern-image-refresh', render); image.onload = null; image.onerror = null } }
}
