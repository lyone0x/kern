import { useEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { Popover } from '../../ui/Popover'
import { platform } from '../../platform'
import { appError } from '../../platform/contract'

export interface SelectedImage {
  element: HTMLElement
  reference: string
  documentPath: string | null
  unavailable: boolean
}

export function ImagePathPopover({ image, onClose }: { image: SelectedImage | null; onClose(): void }) {
  return image ? <PathContent key={`${image.element.dataset.imageId}:${image.documentPath}:${image.reference}`} image={image} onClose={onClose} /> : null
}

function PathContent({ image, onClose }: { image: SelectedImage; onClose(): void }) {
  const [value, setValue] = useState(image.reference)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(true)
  const [unavailable, setUnavailable] = useState(image.unavailable)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const picture = image.element.querySelector('img')
    const update = () => setUnavailable(picture?.hidden === true)
    picture?.addEventListener('load', update)
    picture?.addEventListener('error', update)
    update()
    return () => { picture?.removeEventListener('load', update); picture?.removeEventListener('error', update) }
  }, [image.element])
  useEffect(() => {
    const abort = new AbortController()
    setBusy(true); setValue(image.reference); setStatus('')
    const resolve = async () => {
      if (/^https?:\/\//i.test(image.reference)) return
      if (image.reference.startsWith('kern-import-')) { setValue(''); setStatus('图片正在导入'); return }
      if (!image.documentPath) { setStatus('文档尚未保存'); return }
      if (!platform.resolveImagePath) { setStatus('本地路径需要桌面版'); return }
      try {
        const absolute = await platform.resolveImagePath(image.documentPath, image.reference, abort.signal)
        if (!abort.signal.aborted) setValue(absolute)
      } catch (error) {
        if (abort.signal.aborted) return
        const failure = appError(error)
        setStatus(failure.code === 'NOT_FOUND' ? '图片不存在' : failure.code === 'OUT_OF_WORKSPACE' || failure.code === 'PERMISSION_DENIED' ? '无法访问图片' : failure.message)
      }
    }
    void resolve().finally(() => { if (!abort.signal.aborted) setBusy(false) })
    return () => abort.abort()
  }, [image.documentPath, image.reference, unavailable])
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setStatus('已复制') }
    catch { input.current?.focus(); input.current?.select(); setStatus('按 Ctrl+C 复制') }
  }
  const notice = busy ? '正在解析' : status || (unavailable ? '图片未加载' : '')
  return <Popover open onClose={onClose} label="图片路径" anchor=".kern-image" anchorElement={image.element} side="top" className="image-path-popover">
    <div className="image-path-row">
      <input ref={input} readOnly value={value} title={value} aria-label="图片路径" onFocus={event => event.target.select()} />
      {notice && <span className="image-path-status" role="status" title={notice}>{notice}</span>}
      <button className="icon-button" aria-label="复制图片路径" title="复制图片路径" disabled={busy || !value} onClick={() => void copy()}><Copy size={14} /></button>
    </div>
  </Popover>
}
