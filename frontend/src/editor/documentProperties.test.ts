import { describe, expect, it } from 'vitest'
import { splitProperties } from './documentProperties'

describe('document properties preserve source', () => {
  it('keeps an unclosed structured header as a repairable raw block, without inventing a body', () => {
    for (const raw of ['---\ntitle: Missing close\n\n# Body?', '+++\ntitle = "Missing close"\n'])
      expect(splitProperties(raw)).toMatchObject({ raw, body: '', closed: false, problem: expect.any(String) })
    for (const raw of ['---\n\n普通正文', '正文\n---', '\n---\ntitle: late\n---', '```yaml\n---\na: 1\n---\n```'])
      expect(splitProperties(raw)).toBeUndefined()
  })
  it('keeps exact YAML delimiters, comments, whitespace and separation from the body', () => {
    const raw = '\uFEFF--- \r\n# Keep comment\r\nz: "last"\r\na: 1\r\n\r\n---\t\r\n\r\n'
    const parts = splitProperties(raw + '# 正文\r\n\r\n内容\r\n')!
    expect(parts).toMatchObject({ kind: 'yaml', raw, body: '# 正文\r\n\r\n内容\r\n', closed: true })
    expect(parts.problem).toBeUndefined()
  })
  it('preserves invalid properties without consuming the body or silently fixing syntax', () => {
    for (const raw of ['---\na: [unterminated\n---\n\n', '+++\ntitle = "unterminated\n+++\n\n']) {
      const parts = splitProperties(raw + '# Body\n')!
      expect(parts).toMatchObject({ raw, body: '# Body\n', closed: true })
      expect(parts.problem).toBeTruthy()
    }
  })
})
