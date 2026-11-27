import { useAppStore } from '../app/store'
import { platform } from '../platform'
import { appError } from '../platform/contract'
import type { EditorHandle } from './contract'
import { imageMarkdown, isImageFile } from './imageUtils'
import { settleImage } from './imageTokens'

const editors = new Map<string, EditorHandle>()
export function registerImageEditor(id: string, editor: EditorHandle) {
  editors.set(id, editor)
  return () => { if (editors.get(id) === editor) editors.delete(id) }
}
function setError(id: string, message: string | undefined) {
  useAppStore.setState(s => s.documents[id] ? ({ documents: { ...s.documents, [id]: { ...s.documents[id], assetError: message } } }) : s)
}
function insert(id: string, token: string) {
  const editor = editors.get(id)
  if (editor) { editor.insertImage(token); return }
  const doc = useAppStore.getState().documents[id]
  if (!doc) return
  useAppStore.getState().editDocument(id, `${doc.content}\n\n${imageMarkdown(token)}\n`)
  useAppStore.setState(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], reloadVersion: s.documents[id].reloadVersion + 1 } } }))
}
function resolve(id: string, token: string, src: string | null) {
  settleImage(token, src)
  if (editors.get(id)?.resolveImage(token, src)) return
  const doc = useAppStore.getState().documents[id]
  if (!doc?.content.includes(token)) return // The user may delete the pending image.
  const content = src === null ? doc.content.replaceAll(imageMarkdown(token), '') : doc.content.replaceAll(token, src)
  useAppStore.getState().editDocument(id, content)
  useAppStore.setState(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], reloadVersion: s.documents[id].reloadVersion + 1 } } }))
}
export async function importImages(id: string, files: File[]) {
  let doc = useAppStore.getState().documents[id]
  if (!doc || !files.length) return
  if (!platform.saveImageAsset) { setError(id, '图片导入需要桌面版，浏览器预览不能写入本地文件。'); return }
  if (doc.assetPending || useAppStore.getState().fileOperation || useAppStore.getState().closingWindow) return
  const invalid = files.find(file => !isImageFile(file) || file.size === 0 || file.size > 20 * 1024 * 1024)
  if (invalid) { setError(id, `无法导入 ${invalid.name}：仅支持不超过 20 MB 的 PNG、JPEG、WebP、GIF、SVG 或 AVIF 图片。`); return }
  setError(id, undefined)
  if (!doc.path) {
    useAppStore.getState().notify('请先保存文档，再插入图片。')
    if (!await useAppStore.getState().saveDocument(id)) return
    doc = useAppStore.getState().documents[id]
  }
  if (!doc?.path || !useAppStore.getState().tabs.includes(id)) return
  useAppStore.setState(s => ({ documents: { ...s.documents, [id]: { ...s.documents[id], assetPending: true } } }))
  try {
    for (const file of files) {
      const token = `kern-import-${crypto.randomUUID()}`
      insert(id, token)
      try { resolve(id, token, await platform.saveImageAsset(doc.path, file)) }
      catch (error) { resolve(id, token, null); throw error }
    }
  } catch (error) { setError(id, `${appError(error).message} 请重新粘贴或拖入图片。`) }
  finally {
    useAppStore.setState(s => s.documents[id] ? ({ documents: { ...s.documents, [id]: { ...s.documents[id], assetPending: false } } }) : s)
  }
}
