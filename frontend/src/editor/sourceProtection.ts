import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkFrontmatter from 'remark-frontmatter'

// Let the Markdown library identify metadata; do not interpret its YAML or
// send it through a rich schema that cannot preserve it.
const kinds: ('yaml' | 'toml')[] = ['yaml', 'toml']
const parser = unified().use(remarkParse).use(remarkFrontmatter, kinds)
const closing = { '-': /(?:\r\n|\n|\r)---[ \t]*(?=\r|\n|$)/, '+': /(?:\r\n|\n|\r)\+\+\+[ \t]*(?=\r|\n|$)/ }
/** Offset immediately after a recognised metadata block, or zero for ordinary Markdown. */
export function frontmatterEnd(content: string): number {
  // Metadata can only open a document and ends at its first closing fence, so
  // hand the parser that block alone: parsing a whole note near the large-file
  // limit takes hundreds of milliseconds on every open and mode switch.
  const text = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content
  const fence = text.startsWith('---') ? '-' : text.startsWith('+++') ? '+' : undefined
  if (!fence) return 0
  const end = closing[fence].exec(text)
  if (!end) return 0
  const length = end.index + end[0].length
  const root = parser.parse(text.slice(0, length))
  return kinds.some(kind => kind === root.children[0]?.type) ? content.length - text.length + length : 0
}
export function protectedSourceReason(content: string): string | undefined {
  if (frontmatterEnd(content)) return '文档含有元数据，已使用源码模式保护原文。'
}
