export type InsertKind = 'image' | 'link' | 'table' | 'codeBlock' | 'inlineMath' | 'math' | 'hr' | 'before' | 'after' | 'properties'
export interface LinkInput { text: string; url: string }
export interface EditorInsertion {
  selectedText: string
  can(kind: InsertKind): boolean
  run(kind: InsertKind, link?: LinkInput): void
}

export const emptyProperties = '---\n\n---\n\n'
export function linkInput(input?: LinkInput): LinkInput {
  const url = input?.url.trim() ?? ''
  if (!url || /[\u0000-\u001f\u007f]/.test(url)) throw new Error('请填写有效的链接地址。')
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(url)?.[1].toLowerCase()
  if (scheme && !['http', 'https', 'mailto'].includes(scheme)) throw new Error('仅支持网页、邮件或相对文档链接。')
  return { url, text: input?.text.trim() || url }
}

