import { useAppStore } from '../../app/store'
import { appError } from '../../platform/contract'
import { Popover } from '../../ui/Popover'

export function TabMenu({ target, onClose }: { target: { id: string; point?: { x: number; y: number } } | null; onClose(): void }) {
  const s = useAppStore()
  const doc = target ? s.documents[target.id] : null
  const run = (action: () => void) => { onClose(); action() }
  return <Popover open={!!doc} onClose={onClose} label="标签操作" role="menu" point={target?.point}
    anchor={target ? `[data-tab-id="${CSS.escape(target.id)}"]` : '[data-popover-anchor="workspace"]'}>
    <button className="popover-item" role="menuitem" onClick={() => run(() => s.requestClose(doc!.id))}>关闭标签</button>
    <button className="popover-item" role="menuitem" onClick={() => run(() => s.requestCloseTabs(s.tabs.filter(id => id !== doc!.id)))}>关闭其他标签</button>
    <button className="popover-item" role="menuitem" onClick={() => run(() => s.requestCloseTabs(s.tabs.slice(s.tabs.indexOf(doc!.id) + 1)))}>关闭右侧标签</button>
    <div className="popover-separator" role="separator" />
    <button className="popover-item" role="menuitem" onClick={() => run(() => { void s.saveDocument(doc!.id, true) })}>另存为…<kbd>Ctrl+Shift+S</kbd></button>
    <button className="popover-item" role="menuitem" disabled={!doc?.path} onClick={() => run(() => {
      void navigator.clipboard.writeText(doc!.path!).catch(error => s.notify(appError(error).message))
    })}>复制文件路径</button>
    <button className="popover-item" role="menuitem" disabled={!doc?.path} onClick={() => run(() => s.revealEntry(doc!.path!))}>在资源管理器中显示</button>
    <button className="popover-item" role="menuitem" disabled={!doc?.path} onClick={() => run(() => s.pinDocument(doc!.id))}>固定所在目录</button>
  </Popover>
}
