import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import path from 'node:path'
import { searchSnapshot, settledSearchResults } from './test-support/search-results.mjs'

// Recovery runs keep test tools separate from tagged source and its dependencies.
const { JSDOM } = createRequire(path.resolve('frontend/package.json'))('jsdom')
function page({ titles = ['a.md', 'b.md'], query = 'needle', busy = false, message = '' } = {}) {
  const dom = new JSDOM('<input role="combobox"><div class="search-results"></div><div class="search-message"></div>', { runScripts: 'outside-only' })
  const document = dom.window.document, input = document.querySelector('input'), list = document.querySelector('.search-results'), status = document.querySelector('.search-message')
  input.value = query
  function render({ titles: next = [], busy: pending = false, message: text = '' }) {
    list.replaceChildren(...next.map(title => { const item = document.createElement('button'); item.className = 'search-result'; item.title = title; return item }))
    list.setAttribute('aria-busy', String(pending)); status.textContent = text
  }
  render({ titles, busy, message })
  let calls = 0
  return {
    render, close: () => dom.window.close(), get calls() { return calls },
    async evaluate(fn, arg) {
      calls++
      return dom.window.eval(`(${fn.toString()})(${JSON.stringify(arg)})`)
    },
  }
}

test('completed results come from the same renderer turn even if an index refresh starts before the next CDP call', async () => {
  const p = page(), evaluate = p.evaluate.bind(p)
  const c = { async evaluate(fn, arg) {
    const value = await evaluate(fn, arg)
    // The renderer begins a new scan immediately after replying to CDP.
    p.render({ busy: true, message: '搜索中…' })
    return value
  } }
  try {
    assert.deepEqual(Array.from(await settledSearchResults(c, 'needle')), ['a.md', 'b.md'])
    assert.equal(p.calls, 1, 'The state and result must not be fetched in separate CDP calls')
  } finally { p.close() }
})

test('empty completed results remain valid and real search errors are not retried into success', async () => {
  const p = page({ titles: [], message: '没有匹配结果' })
  try {
    assert.deepEqual(Array.from(await settledSearchResults(p, 'needle')), [])
    p.render({ message: '搜索失败，请重新输入以重试。' })
    await assert.rejects(settledSearchResults(p, 'needle'), /搜索失败/)
  } finally { p.close() }
})

test('partial scans, another query, and a DOM value not yet committed by React are not completed results', async () => {
  const p = page({ titles: [], message: '输入关键词' })
  try {
    assert.equal(await p.evaluate(searchSnapshot, 'needle'), null)
    p.render({ titles: ['partial.md'], busy: true, message: '搜索中…' })
    assert.equal(await p.evaluate(searchSnapshot, 'needle'), null)
    p.render({ titles: ['final.md'] })
    assert.equal(await p.evaluate(searchSnapshot, 'different'), null)
    assert.deepEqual(Array.from((await p.evaluate(searchSnapshot, 'needle')).titles), ['final.md'])
  } finally { p.close() }
})
