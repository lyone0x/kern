import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import path from 'node:path'
import { requestUpdateConfirmation } from './test-support/update-confirmation.mjs'

const { JSDOM } = createRequire(path.resolve('frontend/package.json'))('jsdom')

function fixture(states) {
  const dom = new JSDOM('<main></main>', { runScripts: 'outside-only' })
  let requests = 0, preserved = 0
  return {
    c: { async evaluate(fn) {
      const state = states[Math.min(requests - 1, states.length - 1)]
      dom.window.document.body.innerHTML = state === 'confirm' ? '<div class="dialog-actions"></div>' : state ? '<div class="toast"><span></span></div>' : ''
      if (state && state !== 'confirm') dom.window.document.querySelector('span').textContent = state
      return dom.window.eval(`(${fn.toString()})()`)
    } },
    actions: { async request() { requests++ }, async assertPreserved() { preserved++ } },
    get counts() { return { requests, preserved } },
    close: () => dom.window.close(),
  }
}

test('an observed file-check deferral is retried only after verifying the draft and old process remain intact', async () => {
  const f = fixture(['编辑状态已变化，请稍后重试更新。', 'confirm'])
  try {
    await requestUpdateConfirmation(f.c, f.actions)
    assert.deepEqual(f.counts, { requests: 2, preserved: 1 })
  } finally { f.close() }
})

test('checksum, busy CLI, and other failures remain failures without repeating installation', async () => {
  for (const message of ['已下载文件校验失败，请重新下载。', '请先关闭正在使用 Kern 的 CLI/MCP 会话，再重试更新。', '更新已在准备中。']) {
    const f = fixture([message, 'confirm'])
    try {
      await assert.rejects(requestUpdateConfirmation(f.c, f.actions), /Update preparation failed/)
      assert.deepEqual(f.counts, { requests: 1, preserved: 0 })
    } finally { f.close() }
  }
})

test('missing confirmation and response is not silently clicked again', async () => {
  const f = fixture([''])
  try {
    await assert.rejects(requestUpdateConfirmation(f.c, f.actions, 20), /did not show a save confirmation/)
    assert.deepEqual(f.counts, { requests: 1, preserved: 0 })
  } finally { f.close() }
})

test('a persistent editing guard and failed preservation check cannot turn green through retries', async () => {
  const f = fixture(['请等待当前输入或文件操作完成后再更新。'])
  try {
    await assert.rejects(requestUpdateConfirmation(f.c, f.actions), /three explicit retries/)
    assert.deepEqual(f.counts, { requests: 3, preserved: 3 })
  } finally { f.close() }
  const damaged = fixture(['编辑状态已变化，请稍后重试更新。', 'confirm'])
  try {
    await assert.rejects(requestUpdateConfirmation(damaged.c, { ...damaged.actions, async assertPreserved() { throw Error('draft changed') } }), /draft changed/)
    assert.equal(damaged.counts.requests, 1)
  } finally { damaged.close() }
})
