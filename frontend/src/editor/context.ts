export type FormatCommand = 'indentFirstLine' | 'outdentFirstLine' | 'bold' | 'italic' | 'strike' | 'inlineCode' | 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'heading5' | 'heading6' | 'quote' | 'bulletList' | 'orderedList'
export type EditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll' | FormatCommand
export interface EditorContext {
  anchor: HTMLElement
  point: { x: number; y: number }
  formatting: boolean
  insertion?: import('./insert').EditorInsertion
  can(command: EditCommand): boolean
  run(command: EditCommand): void | Promise<void>
}

/** Use the system clipboard but feed paste back through the editor's existing
 * handlers (including HTML cleanup and image import), never a second parser. */
export async function readClipboard(): Promise<DataTransfer> {
  const data = new DataTransfer()
  try {
    if (!navigator.clipboard.read) {
      data.setData('text/plain', await navigator.clipboard.readText())
      return data
    }
    for (const item of await navigator.clipboard.read()) {
      for (const type of item.types) {
        if (type === 'text/plain' || type === 'text/html') data.setData(type, await (await item.getType(type)).text())
        else if (type.startsWith('image/')) {
          const blob = await item.getType(type)
          const extension = type.slice(6).replace('svg+xml', 'svg').replace('jpeg', 'jpg')
          data.items.add(new File([blob], `剪贴板.${extension}`, { type }))
        }
      }
    }
    return data
  } catch { throw new Error('无法读取剪贴板，请使用 Ctrl+V 粘贴。') }
}

export async function writeClipboard(text: string, html?: string) {
  try {
    if (html && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      })])
    } else await navigator.clipboard.writeText(text)
  } catch { throw new Error('无法写入剪贴板，请使用 Ctrl+C 或 Ctrl+X。') }
}

export function ownsEditingFocus(anchor: HTMLElement) {
  const active = document.activeElement
  return active === document.body || active === anchor || (active !== null && anchor.contains(active))
}

export function requireCurrent(current: () => boolean) {
  if (!current()) throw new Error('编辑位置已改变，请重新打开菜单后操作。')
}
