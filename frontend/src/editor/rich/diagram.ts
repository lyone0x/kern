import mermaidURL from 'mermaid/dist/mermaid.min.js?url'
import bootstrap from './diagramFrame.js?raw'
import { $prose } from '@milkdown/kit/utils'
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import type { Node as Doc } from '@milkdown/kit/prose/model'

// Load the packaged renderer only when a diagram exists. Never insert SVG
// markup from a note into the privileged desktop DOM: display it as an image.
function renderer() {
  const frame = document.createElement('iframe')
  frame.className = 'diagram-renderer'; frame.ariaHidden = 'true'; frame.tabIndex = -1
  frame.sandbox.add('allow-scripts')
  const nonce = crypto.randomUUID(), controller = new AbortController()
  // WebView2 does not route opaque-frame requests through Wails' AssetServer.
  // Read our packaged code in the host, then execute it only inside the sandbox.
  const ready = fetch(mermaidURL, { signal: controller.signal }).then(async response => {
    if (!response.ok) throw new Error('Diagram renderer unavailable')
    const code = (await response.text()).replace(/<\/script/gi, '<\\/script')
    if (controller.signal.aborted) return
    await new Promise<void>(resolve => {
      frame.addEventListener('load', () => resolve(), { once: true })
      frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><script nonce="${nonce}">${code}</script><script nonce="${nonce}">${bootstrap}</script>`
      document.body.append(frame)
    })
  })
  return { frame, ready, destroy() { controller.abort(); frame.remove() } }
}
let shared: ReturnType<typeof renderer> | undefined, serial = 0, users = 0
const releases = new WeakMap<Node, () => void>()
function diagram(source: string) {
  const box = document.createElement('figure'); box.className = 'kern-diagram'; box.contentEditable = 'false'
  const message = document.createElement('span'); message.textContent = '正在显示图表…'; box.append(message)
  if (!source.trim() || source.length > 50000) { message.textContent = '图表为空或过长，请编辑上方原文。'; return box }
  const runtime = shared ??= renderer(); users++
  let generation = 0, url = '', pending: MessagePort | undefined, timer = 0
  const clear = () => { pending?.close(); window.clearTimeout(timer) }
  const show = () => {
    clear(); const version = ++generation
    const style = getComputedStyle(document.documentElement)
    const colors = Object.fromEntries(Object.entries({ card: '--card', text: '--text', border: '--border', muted: '--text-muted', accent: '--accent', tint: '--tinted-tab' }).map(([k, v]) => [k, style.getPropertyValue(v).trim()]))
    const fail = () => { clear(); message.textContent = '图表无法显示，请检查上方原文。'; box.replaceChildren(message) }
    timer = window.setTimeout(fail, 15000)
    void runtime.ready.then(() => {
      if (version !== generation || !runtime.frame.contentWindow) return
      const { port1, port2 } = new MessageChannel(); pending = port1
      port1.onmessage = ({ data }) => {
        if (version !== generation) return
        if (typeof data?.svg !== 'string') { fail(); return }
        clear(); if (url) URL.revokeObjectURL(url)
        const img = document.createElement('img'); img.alt = 'Mermaid 图表'; img.onerror = fail
        if (Number.isFinite(data.width) && data.width > 0) img.width = Math.ceil(Math.min(data.width, 16000))
        url = URL.createObjectURL(new Blob([data.svg], { type: 'image/svg+xml' })); img.src = url; box.replaceChildren(img)
      }
      runtime.frame.contentWindow.postMessage({ source, colors, dark: document.documentElement.dataset.theme === 'dark', id: ++serial }, '*', [port2])
    }).catch(() => { if (version === generation) fail() })
  }
  const theme = new MutationObserver(show); theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); show()
  releases.set(box, () => { generation++; clear(); theme.disconnect(); if (url) URL.revokeObjectURL(url); if (--users === 0) { runtime.destroy(); shared = undefined } })
  return box
}
function diagrams(doc: Doc) {
  const widgets: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'code_block' && node.attrs.language?.toLowerCase() === 'mermaid') {
      const source = node.textContent
      widgets.push(Decoration.widget(pos + node.nodeSize, () => diagram(source), { key: `diagram:${source}`, side: -1, ignoreSelection: true, destroy: el => releases.get(el)?.() }))
    }
  })
  return DecorationSet.create(doc, widgets)
}
const key = new PluginKey<DecorationSet>('kern-diagrams')
export const diagramExtension = $prose(() => new Plugin({ key, state: {
  init: (_config, state) => diagrams(state.doc), apply: (tr, old) => tr.docChanged ? diagrams(tr.doc) : old,
}, props: { decorations: state => key.getState(state) } }))
