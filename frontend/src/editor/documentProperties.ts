import { isMap, isSeq, parseDocument } from 'yaml'
import { parse as parseTOML } from 'smol-toml'
import { frontmatterEnd } from './sourceProtection'

export interface DocumentProperties {
  kind: 'yaml' | 'toml'
  raw: string
  body: string
  closed: boolean
  problem?: string
}

/** Keep the original source slice; never turn metadata into a serialized object. */
export function splitProperties(content: string): DocumentProperties | undefined {
  const end = frontmatterEnd(content)
  if (!end) {
    const opening = /^(?:\uFEFF)?(---|\+\+\+)[ \t]*(?:\r\n|\n|\r)/.exec(content)
    if (!opening) return
    const kind = opening[1] === '+++' ? 'toml' : 'yaml'
    // An ordinary thematic break followed by prose is not a broken header.
    // Let the YAML library recognise structured content; never guess a body boundary.
    if (kind === 'yaml') {
      const parsed = parseDocument(content.slice(opening[0].length))
      if (!isMap(parsed.contents) && !isSeq(parsed.contents)) return
    }
    return { kind, raw: content, body: '', closed: false, problem: '文档属性缺少结束分隔符，请在原文中修复。' }
  }
  const separator = /^(?:[ \t]*(?:\r\n|\n|\r))*/.exec(content.slice(end))![0]
  const boundary = end + separator.length
  const text = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content
  const kind = text.startsWith('+++') ? 'toml' : 'yaml'
  const openLength = /^(?:\uFEFF)?(?:---|\+\+\+)[ \t]*(?:\r\n|\n|\r)/.exec(content)![0].length
  const closeStart = content.slice(0, end).search(/(?:\r\n|\n|\r)(?:---|\+\+\+)[ \t]*$/)
  const value = content.slice(openLength, Math.max(openLength, closeStart))
  return { kind, raw: content.slice(0, boundary), body: content.slice(boundary), closed: true, problem: validateProperties(kind, value) }
}

export function validateProperties(kind: 'yaml' | 'toml', value: string): string | undefined {
  try {
    if (kind === 'yaml') {
      if (parseDocument(value, { uniqueKeys: true }).errors.length) return 'YAML 语法有误，原文已保留。'
    } else parseTOML(value)
  } catch { return `${kind.toUpperCase()} 语法有误，原文已保留。` }
}

