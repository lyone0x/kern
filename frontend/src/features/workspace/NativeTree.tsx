import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Check, ChevronRight, FileText, Folder, MoreHorizontal } from 'lucide-react'
import { isDirty, useAppStore } from '../../app/store'
import { platform } from '../../platform'
import { appError, isInsideDirectory } from '../../platform/contract'
import type { TreeEntry } from '../../platform/contract'
import { Popover } from '../../ui/Popover'
import { Dialog } from '../../ui/Dialog'
import './tree.css'

type Editing = { parent: string; entry?: TreeEntry; isDir: boolean }
type Menu = { entry: TreeEntry; rootId?: string; point?: { x: number; y: number } }
const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')))

function InlineName({ editing, onDone }: { editing: Editing; onDone(): void }) {
  const [name, setName] = useState(editing.entry?.name ?? (editing.isDir ? '新建文件夹' : '未命名.md'))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const cancelled = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { const frame = requestAnimationFrame(() => {
    input.current?.focus(); input.current?.setSelectionRange(0, editing.isDir ? name.length : Math.max(0, name.lastIndexOf('.')))
  }); return () => cancelAnimationFrame(frame) }, [])
  const submit = async () => {
    if (pending.current || cancelled.current) return
    pending.current = true; setBusy(true); setError('')
    try {
      if (!name.trim()) throw new Error('名称不能为空。')
      const s = useAppStore.getState()
      if (editing.entry) await s.renameEntry(editing.entry.path, name)
      else await s.createEntry(editing.parent, name, editing.isDir)
      onDone()
    } catch (failure) { setError(appError(failure).message); input.current?.focus() }
    finally { pending.current = false; setBusy(false) }
  }
  return <div>
    <div className="tree-inline-row">{editing.isDir ? <Folder size={14} /> : <FileText size={14} />}
      <input ref={input} aria-label={editing.entry ? '重命名' : editing.isDir ? '新建文件夹名称' : '新建文档名称'} value={name} disabled={busy}
        aria-invalid={!!error} onChange={e => { setName(e.target.value); setError('') }} onBlur={() => { void submit() }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') { e.preventDefault(); void submit() }
          if (e.key === 'Escape') { e.preventDefault(); cancelled.current = true; onDone() }
        }} />
    </div>
    {error && <div className="tree-operation-error" role="alert">{error}</div>}
  </div>
}

interface RowsProps {
  path: string
  editing: Editing | null
  onEditDone(): void
  menu(event: MouseEvent | KeyboardEvent, entry: TreeEntry, rootId?: string): void
}
function DirectoryRows({ path, editing, onEditDone, menu }: RowsProps) {
  const revision = useAppStore(s => s.treeRevision)
  const visibilityChanging = useAppStore(s => s.visibilityChanging)
  const localRevision = useAppStore(s => s.treeChanges[path] ?? 0)
  const expanded = useAppStore(s => s.expandedDirs)
  const activeId = useAppStore(s => s.activeId)
  const documents = useAppStore(s => s.documents)
  const [entries, setEntries] = useState<TreeEntry[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let current = true
    setLoading(true); setError('')
    if (visibilityChanging) { setEntries([]); return }
    void platform.listDir!(path).then(result => { if (current) setEntries(result) }).catch(failure => { if (current) setError(appError(failure).message) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [path, revision, localRevision, retry, visibilityChanging])
  return <div className="tree-files" role="group">
    {editing && !editing.entry && editing.parent === path && <InlineName key={`${path}:${editing.isDir}`} editing={editing} onDone={onEditDone} />}
    {entries.map(entry => {
      const doc = Object.values(documents).find(d => d.path && d.path.toLowerCase() === entry.path.toLowerCase())
      const open = expanded.includes(entry.path)
      return <div key={entry.path}>
        {editing?.entry?.path === entry.path ? <InlineName editing={editing} onDone={onEditDone} /> : <button
          className={`file-row ${doc?.id === activeId ? 'selected' : ''} ${entry.hidden ? 'hidden-entry' : ''}`} title={entry.path} data-tree-path={entry.path}
          aria-expanded={entry.isDir ? open : undefined} onClick={() => entry.isDir ? useAppStore.getState().toggleFolder(entry.path) : void useAppStore.getState().openPath(entry.path)}
          onContextMenu={e => menu(e, entry)} onKeyDown={e => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) menu(e, entry)
            if (entry.isDir && ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open))) { e.preventDefault(); useAppStore.getState().toggleFolder(entry.path) }
          }}>
          {entry.isDir && <ChevronRight size={12} className={open ? 'tree-chevron-open' : ''} />}
          {entry.isDir ? <Folder size={14} /> : <FileText size={14} />}<span>{entry.name}</span>{doc && isDirty(doc) && <i className="dirty-dot" aria-label="未保存" />}
        </button>}
        {entry.isDir && open && <DirectoryRows path={entry.path} editing={editing} onEditDone={onEditDone} menu={menu} />}
      </div>
    })}
    {error ? <div className="tree-operation-error" role="alert">{error}<button onClick={() => setRetry(r => r + 1)}>重试</button></div>
      : loading ? <span className="empty-directory" role="status">正在读取…</span>
        : !entries.length && !editing && <span className="empty-directory">没有可显示的 Markdown</span>}
  </div>
}

export function NativeTree() {
  const s = useAppStore()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<TreeEntry | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const [busy, setBusy] = useState(false)
  const showMenu = (event: MouseEvent | KeyboardEvent, entry: TreeEntry, rootId?: string) => {
    event.preventDefault(); event.stopPropagation()
    const point = 'clientX' in event && event.clientX ? { x: event.clientX, y: event.clientY } : undefined
    setMenu({ entry, rootId, point })
  }
  const startCreate = (isDir: boolean) => {
    if (!menu) return
    const parent = menu.entry.isDir ? menu.entry.path : parentOf(menu.entry.path)
    if (menu.rootId) { if (s.directories.find(d => d.id === menu.rootId)?.collapsed) s.toggleDirectory(menu.rootId) }
    else if (!s.expandedDirs.includes(parent)) s.toggleFolder(parent)
    setEditing({ parent, isDir }); setMenu(null)
  }
  const deleteItem = async () => {
    if (!deleting || busy) return
    setBusy(true); setDeleteError('')
    try { await s.trashEntry(deleting.path); setDeleting(null) }
    catch (error) { setDeleteError(appError(error).message) }
    finally { setBusy(false) }
  }
  return <>
    {s.directories.map(directory => {
      const entry = { path: directory.path, name: directory.name, isDir: true }
      return <section className="tree-root" key={directory.id}>
        <div className="root-row" onContextMenu={e => showMenu(e, entry, directory.id)}>
          <button className="root-toggle" title={directory.path} data-tree-path={directory.path} onClick={() => s.toggleDirectory(directory.id)} aria-expanded={!directory.collapsed}
            onKeyDown={e => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) showMenu(e, entry, directory.id) }}>
            <ChevronRight size={12} className={directory.collapsed ? '' : 'expanded'} /><Folder size={15} className="accent" /><span className="root-label">{directory.name}</span>
          </button>
          <button className="icon-button root-menu" aria-label={`${directory.name} 操作`} title={`${directory.name} 操作`} onClick={e => {
            if (menu?.rootId === directory.id) setMenu(null); else { e.preventDefault(); setMenu({ entry, rootId: directory.id }) }
          }}><MoreHorizontal size={14} /></button>
        </div>
        {!directory.collapsed && <DirectoryRows path={directory.path} editing={editing} onEditDone={() => setEditing(null)} menu={showMenu} />}
      </section>
    })}
    <Popover open={!!menu} onClose={() => setMenu(null)} label="文件操作" role="menu" point={menu?.point}
      anchor={menu ? `[data-tree-path="${CSS.escape(menu.entry.path)}"]` : '[data-popover-anchor="workspace"]'}>
      <button className="popover-item" role="menuitem" onClick={() => startCreate(false)}>新建文档</button>
      <button className="popover-item" role="menuitem" onClick={() => startCreate(true)}>新建文件夹</button>
      {!menu?.rootId && <button className="popover-item" role="menuitem" onClick={() => { if (menu) setEditing({ parent: parentOf(menu.entry.path), entry: menu.entry, isDir: menu.entry.isDir }); setMenu(null) }}>重命名</button>}
      <button className="popover-item" role="menuitem" onClick={() => { if (menu) s.revealEntry(menu.entry.path); setMenu(null) }}>在资源管理器中显示</button>
      {menu?.entry.isDir && <button className="popover-item" role="menuitemcheckbox" aria-checked={!!s.config?.showHidden} disabled={s.visibilityChanging}
        onClick={() => { void s.setShowHidden(!s.config?.showHidden); setMenu(null) }}>
        <span>显示隐藏项</span>{s.config?.showHidden && <Check size={14} />}
      </button>}
      <div className="popover-separator" role="separator" />
      {menu?.rootId ? <button className="popover-item" role="menuitem" onClick={() => { s.removeDirectory(menu.rootId!); setMenu(null) }}>从工作区移除</button>
        : <button className="popover-item" role="menuitem" onClick={() => { setDeleting(menu?.entry ?? null); setDeleteError(''); setMenu(null) }}>移至回收站</button>}
    </Popover>
    <Dialog open={!!deleting} onClose={() => { if (!busy) setDeleting(null) }} title="移至回收站？" description="文件可以从 Windows 回收站恢复">
      <div className="dialog-body"><p>{deleting?.name}{deleting?.isDir ? '及其全部内容' : ''}将移至系统回收站。</p>
        {deleting && s.tabs.some(id => isInsideDirectory(s.documents[id].path, deleting.path) && isDirty(s.documents[id])) && <p>此位置有未保存文档，请先保存或关闭后再操作。</p>}
        {deleteError && <p className="error-text" role="alert">{deleteError}</p>}</div>
      <div className="dialog-actions"><button className="secondary-button" disabled={busy} onClick={() => setDeleting(null)}>取消</button><button className="primary-button" disabled={busy} onClick={() => void deleteItem()}>{busy ? '正在移动…' : '移至回收站'}</button></div>
    </Dialog>
  </>
}
