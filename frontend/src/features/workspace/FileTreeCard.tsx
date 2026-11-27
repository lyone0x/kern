import { ChevronRight, ExternalLink, FileText, Folder, MoreHorizontal, Plus, Search, SearchCode, FolderOpen, FilePlus2 } from 'lucide-react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { isDirty, useAppStore } from '../../app/store'
import { isInsideDirectory } from '../../platform/contract'
import { IconButton } from '../../ui/Button'
import { platform } from '../../platform'
import { NativeTree } from './NativeTree'

export function FileTreeCard() {
  const s = useAppStore()
  return <aside className={`inset-card file-tree ${s.leftOpen ? '' : 'pane-hidden'}`} aria-label="轻工作区">
    <div className="panel-header">
      <button className="small-button" onClick={s.mountDirectory}><Plus size={12} /><span>添加目录</span></button>
      <div className="button-group">
        <IconButton label="快速打开 (Ctrl+P)" data-popover-anchor="quick" aria-haspopup="dialog" aria-expanded={s.overlay === 'quick'} onClick={() => s.openOverlay(s.overlay === 'quick' ? null : 'quick')}><Search size={14} /></IconButton>
        <IconButton label="全文搜索 (Ctrl+Shift+F)" data-popover-anchor="search" aria-haspopup="dialog" aria-expanded={s.overlay === 'search'} onClick={() => s.openOverlay(s.overlay === 'search' ? null : 'search')}><SearchCode size={15} /></IconButton>
      </div>
    </div>
    <div className="tree-content">
      {!s.directories.length && <div className="pane-empty"><FolderOpen size={25} /><p>还没有固定目录</p><span>添加常用目录，<br />让下一次写作从这里开始。</span></div>}
      {platform.kind === 'wails' ? <NativeTree /> : s.directories.map(directory => {
        const files = Object.values(s.documents).filter(doc => isInsideDirectory(doc.path, directory.path))
        return <section className="tree-root" key={directory.id}>
          <div className="root-row">
            <button className="root-toggle" title={directory.path} onClick={() => s.toggleDirectory(directory.id)} aria-expanded={!directory.collapsed}>
              <ChevronRight size={12} className={directory.collapsed ? '' : 'expanded'} /><Folder size={15} className="accent" />
              <span className="root-label">{directory.name}</span>
            </button>
            <DropdownMenu.Root modal={false}><DropdownMenu.Trigger asChild><button className="icon-button root-menu" aria-label={`${directory.name} 操作`}><MoreHorizontal size={14} /></button></DropdownMenu.Trigger>
              <DropdownMenu.Portal><DropdownMenu.Content className="menu-popup" sideOffset={4} collisionPadding={6} align="start">
                <DropdownMenu.Item onSelect={s.newDocument}><FilePlus2 size={14} />新建文档</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => s.notify('在资源管理器中打开将在桌面版接入。')}><ExternalLink size={14} />在资源管理器中打开</DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => s.removeDirectory(directory.id)}>从工作区移除</DropdownMenu.Item>
              </DropdownMenu.Content></DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
          {!directory.collapsed && <div className="tree-files">
            {files.map(file => <button className={`file-row ${s.activeId === file.id ? 'selected' : ''}`} key={file.id} onClick={() => s.openDocument(file.id)} title={file.path ?? file.name}>
              <FileText size={14} /><span>{file.name}</span>{isDirty(file) && <i className="dirty-dot" aria-label="未保存" />}
            </button>)}
            {!files.length && <span className="empty-directory">此目录暂无文档</span>}
          </div>}
        </section>
      })}
    </div>
    <div className="tree-footer">
      <button className="open-file-button" data-popover-anchor="open" aria-haspopup="dialog" aria-expanded={s.overlay === 'open'} onClick={() => s.openOverlay(s.overlay === 'open' ? null : 'open')}><FolderOpen size={14} />打开文件…<kbd>Ctrl+O</kbd></button>
      <div><span>本地工作区</span><span>Ctrl+P 跳转</span></div>
    </div>
  </aside>
}
