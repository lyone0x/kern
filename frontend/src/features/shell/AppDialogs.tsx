import { lazy, Suspense, useEffect } from 'react'
import { X } from 'lucide-react'
import { useAppStore } from '../../app/store'
import { Dialog } from '../../ui/Dialog'
import { Popover } from '../../ui/Popover'
import { platform } from '../../platform'
import { UpdateControls } from './UpdateControls'

const PreviewMenu = import.meta.env.DEV && import.meta.env.VITE_PLATFORM !== 'wails' ? lazy(() => import('../../dev/PreviewMenu')) : null

export function AppDialogs() {
  const s = useAppStore()
  const closing = s.closeRequest ? s.documents[s.closeRequest] : null
  useEffect(() => {
    if (!s.toast) return
    const timer = setTimeout(() => s.notify(null), 4200)
    return () => clearTimeout(timer)
  }, [s.toast, s.notify])
  return <>
    <Popover open={s.overlay === 'about'} onClose={() => s.openOverlay(null)} label="关于 Kern" anchor='[data-popover-anchor="about"]' className="about-popover">
      <div className="popover-row about-brand"><img src="./icons/kern-full.svg" alt="" width="24" height="24" /><strong>Kern</strong><span>{import.meta.env.VITE_APP_VERSION}</span></div>
      <div className="popover-separator" role="separator" />
      <div className="popover-row"><span>新建文档</span><kbd>Ctrl+N</kbd></div>
      <div className="popover-row"><span>快速打开</span><kbd>Ctrl+P</kbd></div>
      <div className="popover-row"><span>全文搜索</span><kbd>Ctrl+Shift+F</kbd></div>
      <div className="popover-row"><span>预览 / 源码</span><kbd>Ctrl+/</kbd></div>
      <div className="popover-row"><span>关闭标签</span><kbd>Ctrl+W</kbd></div>
      <UpdateControls />
    </Popover>
    <Dialog open={!!closing} onClose={s.cancelClose} title="保留这份文档的修改？" description="选择保存、不保存或取消关闭">
      <div className="dialog-body"><p><strong>{closing?.name}</strong> 中有尚未保存的修改。</p>{platform.kind === 'browser-preview' && <p>当前是浏览器预览。“保存”只会保留到本页内存，刷新页面会重置文档。</p>}{closing?.error && <p className="error-text" role="alert">{closing.error}</p>}{closing?.externalContent !== undefined && <p className="error-text">请先取消关闭并处理外部修改冲突。</p>}</div>
      <div className="dialog-actions"><button className="secondary-button" onClick={s.cancelClose}>取消</button><button className="secondary-button" disabled={closing?.saveState === 'saving'} onClick={() => closing && s.closeDocument(closing.id, true)}>不保存</button><button className="primary-button" disabled={closing?.saveState === 'saving' || closing?.externalContent !== undefined} onClick={async () => { if (closing && await s.saveDocument(closing.id)) s.closeDocument(closing.id) }}>{closing?.saveState === 'saving' ? '正在保存…' : '保存'}</button></div>
    </Dialog>
    {PreviewMenu && s.overlay === 'preview' && <Suspense fallback={null}><PreviewMenu /></Suspense>}
    {s.toast && <div className="toast" role="status"><span>{s.toast}</span><button className="icon-button" aria-label="关闭提示" onClick={() => s.notify(null)}><X size={13} /></button></div>}
  </>
}
