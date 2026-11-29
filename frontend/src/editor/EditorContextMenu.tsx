import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Popover } from '../ui/Popover'
import { useAppStore } from '../app/store'
import type { EditCommand, EditorContext } from './context'
import { linkInput, type InsertKind } from './insert'
import { pickImages } from './pickImages'

const editing: [EditCommand, string, string?][] = [
  ['undo', '撤销', 'Ctrl+Z'], ['redo', '重做', 'Ctrl+Y'],
  ['cut', '剪切', 'Ctrl+X'], ['copy', '复制', 'Ctrl+C'], ['paste', '粘贴', 'Ctrl+V'], ['selectAll', '全选', 'Ctrl+A'],
]
const formats: [EditCommand, string, string?][] = [['bold', '粗体', 'Ctrl+B'], ['italic', '斜体', 'Ctrl+I'], ['strike', '删除线'], ['inlineCode', '行内代码']]
const paragraphs: [EditCommand, string][] = [['paragraph', '正文'], ['heading1', '标题 1'], ['heading2', '标题 2'], ['heading3', '标题 3'], ['heading4', '标题 4'], ['quote', '引用'], ['bulletList', '无序列表'], ['orderedList', '有序列表']]

const insertions: [InsertKind, string][] = [['image', '图片…'], ['link', '链接…'], ['table', '表格'], ['codeBlock', '代码块'], ['inlineMath', '行内公式'], ['math', '公式块'], ['hr', '分隔线'], ['before', '前方段落'], ['after', '后方段落'], ['properties', '文档属性']]

export function EditorContextMenu({ context, documentId, onClose }: { context: EditorContext; documentId: string; onClose(): void }) {
  const [group, setGroup] = useState<'edit' | 'format' | 'paragraph' | 'insert' | 'link'>('edit')
  const [text, setText] = useState(context.insertion?.selectedText ?? '')
  const [url, setURL] = useState('')
  const [error, setError] = useState('')
  const changeGroup = (next: typeof group) => {
    setGroup(next)
    requestAnimationFrame(() => document.querySelector<HTMLElement>(next === 'link' ? '.editor-context-menu [aria-label="链接地址"]' : '.editor-context-menu [role="menuitem"]:not(:disabled)')?.focus())
  }
  const execute = (command: EditCommand) => {
    onClose()
    void Promise.resolve().then(() => context.run(command)).catch(error => useAppStore.getState().notify(error instanceof Error ? error.message : '操作失败，请重试。'))
  }
  const insert = (kind: InsertKind) => {
    if (kind === 'link') { changeGroup('link'); return }
    onClose()
    try {
      if (kind === 'image') pickImages(documentId, context, message => useAppStore.getState().notify(message))
      else context.insertion?.run(kind)
    } catch (error) { useAppStore.getState().notify(error instanceof Error ? error.message : '无法插入，请重试。') }
  }
  return <Popover open onClose={onClose} label={group === 'link' ? '插入链接' : '编辑操作'} role={group === 'link' ? 'dialog' : 'menu'} anchor=".ProseMirror,.source-editor .cm-content" anchorElement={context.anchor} point={context.point} className={`editor-context-menu${group === 'link' ? ' editor-link-form' : ''}`}>
    {group === 'link' ? <form onSubmit={event => {
      event.preventDefault()
      try { const link = linkInput({ text, url }); context.insertion?.run('link', link); onClose() }
      catch (error) { setError(error instanceof Error ? error.message : '无法插入链接。') }
    }}>
      <label className="editor-link-row">文字<input aria-label="链接文字" value={text} onChange={event => setText(event.target.value)} placeholder="选填" /></label>
      <label className="editor-link-row">地址<input aria-label="链接地址" value={url} onChange={event => { setURL(event.target.value); setError('') }} placeholder="https:// 或相对路径" /></label>
      {error && <div className="editor-link-error" role="alert">{error}</div>}
      <div className="editor-link-actions"><button type="button" onClick={() => changeGroup('insert')}>返回</button><button type="submit" disabled={!url.trim()}>插入</button></div>
    </form> : <div onKeyDown={event => {
      if (event.key === 'ArrowLeft' && group !== 'edit') { event.preventDefault(); changeGroup('edit') }
    }}>
      {group !== 'edit' && <><button className="popover-item context-back" role="menuitem" onClick={() => changeGroup('edit')}><ChevronLeft size={14} />返回</button><div className="popover-separator" role="separator" /></>}
      {group === 'insert' ? insertions.map(([kind, label]) => <button key={kind} className="popover-item" role="menuitem" disabled={!context.insertion?.can(kind)} onClick={() => insert(kind)}>{label}</button>) : (group === 'edit' ? editing : group === 'format' ? formats : paragraphs).map(([command, label, shortcut]) => <button key={command} className="popover-item" role="menuitem" disabled={!context.can(command)} onClick={() => execute(command)}>{label}{shortcut && <kbd>{shortcut}</kbd>}</button>)}
      {group === 'edit' && context.formatting && <><div className="popover-separator" role="separator" />
        <button className="popover-item" role="menuitem" aria-haspopup="menu" onClick={() => changeGroup('format')} onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); changeGroup('format') } }}>文本格式<ChevronRight size={14} /></button>
        <button className="popover-item" role="menuitem" aria-haspopup="menu" onClick={() => changeGroup('paragraph')} onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); changeGroup('paragraph') } }}>段落<ChevronRight size={14} /></button>
      </>}
      {group === 'edit' && context.insertion && <button className="popover-item" role="menuitem" aria-haspopup="menu" onClick={() => changeGroup('insert')} onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); changeGroup('insert') } }}>插入<ChevronRight size={14} /></button>}
    </div>}
  </Popover>
}
