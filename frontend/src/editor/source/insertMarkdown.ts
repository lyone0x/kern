import { toMarkdown } from 'mdast-util-to-markdown'
import { gfmTableToMarkdown } from 'mdast-util-gfm-table'
import { mathToMarkdown } from 'mdast-util-math'
import type { Root, RootContent } from 'mdast'

import { linkInput, type InsertKind, type LinkInput } from '../insert'

/** Standard mdast extensions serialize inserted fragments, including escaped
 * labels/URLs and code fences. Existing source is never reserialized. */
export function insertionMarkdown(kind: Exclude<InsertKind, 'image' | 'before' | 'after' | 'properties'>, selectedText: string, link?: LinkInput) {
  let node: RootContent
  switch (kind) {
    case 'link': {
      const input = linkInput(link)
      node = { type: 'paragraph', children: [{ type: 'link', url: input.url, children: [{ type: 'text', value: input.text }] }] }
      break
    }
    case 'codeBlock': node = { type: 'code', lang: '', value: selectedText }; break
    case 'math': node = { type: 'math', value: selectedText || 'x', meta: null }; break
    case 'inlineMath': node = { type: 'paragraph', children: [{ type: 'inlineMath', value: selectedText || 'x' }] }; break
    case 'hr': node = { type: 'thematicBreak' }; break
    case 'table': node = { type: 'table', align: [null, null, null], children: Array.from({ length: 3 }, () => ({ type: 'tableRow', children: Array.from({ length: 3 }, () => ({ type: 'tableCell', children: [] })) })) }; break
  }
  const root: Root = { type: 'root', children: [node] }
  const source = toMarkdown(root, { extensions: [gfmTableToMarkdown(), mathToMarkdown()], fences: true }).replace(/\n$/, '')
  // Leave an editable empty line between the library-generated fences.
  return kind === 'codeBlock' && !selectedText ? source.replace('\n', '\n\n') : source
}
