import { describe, expect, it } from 'vitest'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkFrontmatter from 'remark-frontmatter'
import { frontmatterEnd, protectedSourceReason } from './sourceProtection'

describe('preview source protection', () => {
  it('keeps YAML metadata in source even when it resembles a heading', () => {
    expect(protectedSourceReason('---\ntitle: 标题\ntags: [one, two]\n---\n\n# 正文')).toBeTruthy()
  })
  it('gives the source outline the exact boundary, including BOM and CRLF', () => {
    const metadata = '\uFEFF---\r\n# not a heading\r\n---', body = '\r\n# 正文'
    expect((metadata + body).slice(frontmatterEnd(metadata + body))).toBe(body)
  })
  it('protects TOML metadata too', () => {
    expect(protectedSourceReason('+++\ntitle = "标题"\n+++\n\n正文')).toBeTruthy()
  })
  it('recognises metadata behind a byte order mark and with Windows line endings', () => {
    expect(protectedSourceReason('\uFEFF---\r\ntitle: 标题\r\n---\r\n\r\n# 正文')).toBeTruthy()
  })
  it('agrees with the Markdown library about where metadata ends', () => {
    const parser = unified().use(remarkParse).use(remarkFrontmatter, ['yaml', 'toml'])
    const body = '\n\n# 正文\n\n---\n\n段落\n'
    for (const head of ['---\n---', '---\n\n---', '--- \na: 1\n---\t', '---\na: 1\n---x\nb: 2\n---', '---\na: 1\n ---\n---', '---\na: 1\n----\n',
      '---\na: 1\n+++', '+++\na = 1\n---\n+++', '----\na: 1\n----', '---a\nb\n---', '---\na: 1', ' ---\na: 1\n---', '---\ra: 1\r---', '+++\n+++']) {
      const md = head + body, found = ['yaml', 'toml'].includes(parser.parse(md).children[0]?.type)
      expect(!!protectedSourceReason(md), JSON.stringify(head)).toBe(found)
    }
  })
  it('allows ordinary rules, setext headings, fenced examples and blocks that do not open the document', () => {
    for (const md of ['# 标题\n\n---\n\n正文', '标题\n---\n\n正文', '```yaml\n---\ntitle: example\n---\n```', '---\n\n正文',
      '\n---\ntitle: late\n---', '正文\n\n---\ntitle: late\n---'])
      expect(protectedSourceReason(md)).toBeUndefined()
  })
})
