import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as Menu from '@radix-ui/react-menu'
import { Bold, ChevronRight, ClipboardPaste, Code, Copy, IndentDecrease, IndentIncrease, Italic, List, ListOrdered, Quote, Redo2, Scissors, Undo2, type LucideIcon } from 'lucide-react'
import { Popover } from '../ui/Popover'
import { useAppStore } from '../app/store'
import type { EditCommand, EditorContext } from './context'
import { linkInput, type InsertKind } from './insert'
import { pickImages } from './pickImages'

const formats: [EditCommand, string][] = [['bold', '粗体'], ['italic', '斜体'], ['strike', '删除线'], ['inlineCode', '行内代码']]
const paragraphs: [EditCommand, string][] = [['paragraph', '正文'], ['heading1', '标题 1'], ['heading2', '标题 2'], ['heading3', '标题 3'], ['heading4', '标题 4'], ['heading5', '标题 5'], ['heading6', '标题 6'], ['quote', '引用'], ['bulletList', '无序列表'], ['orderedList', '有序列表']]
const insertions: [InsertKind, string][] = [['image', '图片…'], ['link', '链接…'], ['table', '表格'], ['codeBlock', '代码块'], ['inlineMath', '行内公式'], ['math', '公式块'], ['hr', '分隔线'], ['before', '前方段落'], ['after', '后方段落'], ['properties', '文档属性']]
const surface = 'menu-popup editor-context-menu'

function Group({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const hover = useRef<number | undefined>(undefined)
  const cancel = () => window.clearTimeout(hover.current)
  useEffect(() => cancel, [])
  return <Menu.Sub open={open} onOpenChange={setOpen}>
    <Menu.SubTrigger asChild onPointerEnter={event => {
      if (event.pointerType !== 'mouse') return
      const trigger = event.currentTarget
      cancel(); hover.current = window.setTimeout(() => { trigger.focus({preventScroll:true}); setOpen(true) }, 150)
    }} onPointerLeave={cancel}><button className="popover-item">{label}<ChevronRight size={14} /></button></Menu.SubTrigger>
    <Menu.Portal><Menu.SubContent aria-label={label} className={surface} loop sideOffset={2} collisionPadding={6}>{children}</Menu.SubContent></Menu.Portal>
  </Menu.Sub>
}

function LinkForm({ context, onClose }: {context: EditorContext; onClose(): void}) {
  const [text, setText] = useState(context.insertion?.selectedText ?? '')
  const [url, setURL] = useState(''), [error, setError] = useState('')
  return <Popover open onClose={onClose} label="插入链接" anchor=".ProseMirror,.source-editor .cm-content" anchorElement={context.anchor} point={context.point} className="editor-context-menu editor-link-form">
    <form onSubmit={event => { event.preventDefault(); try { context.insertion?.run('link', linkInput({text,url})); onClose() } catch (e) { setError(e instanceof Error ? e.message : '无法插入链接。') } }}>
      <label className="editor-link-row">文字<input aria-label="链接文字" value={text} onChange={e => setText(e.target.value)} placeholder="选填" /></label>
      <label className="editor-link-row">地址<input autoFocus aria-label="链接地址" value={url} onChange={e => { setURL(e.target.value); setError('') }} placeholder="https:// 或相对路径" /></label>
      {error && <div className="editor-link-error" role="alert">{error}</div>}
      <div className="editor-link-actions"><button type="button" onClick={onClose}>取消</button><button type="submit" disabled={!url.trim()}>插入</button></div>
    </form>
  </Popover>
}

export function EditorContextMenu({ context, documentId, onClose }: { context: EditorContext; documentId: string; onClose(): void }) {
  const [link, setLink] = useState(false)
  const outside = useRef(false)
  const anchor = useRef({ getBoundingClientRect: () => new DOMRect(context.point.x, context.point.y, 0, 0) })
  if (link) return <LinkForm context={context} onClose={onClose} />
  const report = (e: unknown) => useAppStore.getState().notify(e instanceof Error ? e.message : '操作失败，请重试。')
  const item = (command: EditCommand, label: string, Icon?: LucideIcon) => {
    const disabled = !context.can(command)
    return <Menu.Item key={command} asChild disabled={disabled} textValue={label} onSelect={() => {
      void Promise.resolve().then(() => context.run(command)).catch(report)
    }}><button disabled={disabled} className={Icon ? 'context-tool' : 'popover-item'} title={Icon ? label : undefined}>
      {Icon && <Icon size={15} aria-hidden="true" />}<span className={Icon ? 'context-tool-label' : undefined}>{label}</span>
    </button></Menu.Item>
  }
  return <Menu.Root open modal={false} onOpenChange={open => { if (!open) onClose() }}>
    <Menu.Anchor virtualRef={anchor} />
    <Menu.Portal><Menu.Content aria-label="编辑操作" data-popover-surface className={surface} loop align="start" sideOffset={4} collisionPadding={6}
      onInteractOutside={() => { outside.current = true }} onCloseAutoFocus={event => {
        event.preventDefault()
        if (!outside.current && context.anchor.isConnected && document.activeElement === document.body && !document.querySelector('[data-popover-surface]')) context.anchor.focus({preventScroll:true})
      }}>
      <div className="context-tools" role="group" aria-label="编辑">
        {item('undo','撤销',Undo2)}{item('redo','重做',Redo2)}{item('cut','剪切',Scissors)}{item('copy','复制',Copy)}{item('paste','粘贴',ClipboardPaste)}
      </div>
      {item('selectAll','全选')}
      {context.formatting && <><Menu.Separator />
        <div className="context-tools" role="group" aria-label="快捷格式">{item('bold','粗体',Bold)}{item('italic','斜体',Italic)}{item('inlineCode','行内代码',Code)}{item('quote','引用',Quote)}{item('orderedList','有序列表',ListOrdered)}{item('bulletList','无序列表',List)}</div>
        <div className="context-tools" role="group" aria-label="首行缩进">{item('outdentFirstLine','减少首行缩进',IndentDecrease)}{item('indentFirstLine','增加首行缩进',IndentIncrease)}</div>
        <Menu.Separator /><Group label="段落">{paragraphs.map(([id,label]) => item(id,label))}</Group>
        <Group label="文本格式">{formats.map(([id,label]) => item(id,label))}</Group>
      </>}
      {context.insertion && <Group label="插入">{insertions.map(([kind,label]) => {
        const disabled = !context.insertion?.can(kind)
        return <Menu.Item asChild key={kind} disabled={disabled} onSelect={event => {
          if (kind === 'link') { event.preventDefault(); setLink(true); return }
          try { if (kind === 'image') pickImages(documentId,context,message => useAppStore.getState().notify(message)); else context.insertion?.run(kind) } catch (e) { report(e) }
        }}><button className="popover-item" disabled={disabled}>{label}</button></Menu.Item>
      })}</Group>}
    </Menu.Content></Menu.Portal>
  </Menu.Root>
}
