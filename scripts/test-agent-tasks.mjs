import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktop } from './test-support/desktop.mjs'
import { mcpClient } from './test-support/mcp-client.mjs'

await desktop(9269, async ({ c, cli, dir, data, notes, note, back, fresh, raw, button, delay, restart }) => {
  await c.evaluate(() => {
    window.taskRPCErrors = []; const original = window.fetch
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (!response.ok && String(args[0]).includes('wails/runtime')) window.taskRPCErrors.push({ request: args[1]?.body, error: await response.clone().text() })
      return response
    }
  })
  const client = await mcpClient(path.join(dir, 'kern-cli.exe'))
  try {
    const list = (await client.request('tools/list', {}).promise).result.tools
    for (const name of ['task_create', 'task_rename', 'task_end', 'task_list']) assert(list.some(t => t.name === name))
    assert(list.find(t => t.name === 'doc_read').inputSchema.properties.task_id)
    const first = cli(['task', 'create', '--name', '整理章节'])
    const second = await client.tool('task_create', { name: '检查引用' })
    assert.notEqual(first.id, second.id)
    await client.tool('task_rename', { task_id: second.id, name: '核对引用' })
    await c.key('/', 'Slash', 191, 2); await c.wait(() => !!document.querySelector('.source-editor .cm-content'))
    await c.evaluate(() => document.querySelector('.source-editor .cm-content').focus()); await c.key('End', 'End', 35, 2); await c.text('TASK_PRIVATE_DRAFT')
    const before = await c.evaluate(() => ({ focus: document.activeElement.className, text: document.querySelector('.cm-content').textContent, offset: getSelection().anchorOffset }))
    const outline = cli(['doc', 'outline', '--path', note, '--task-id', first.id])
    const staged = cli(['doc', 'patch', '--path', note, '--task-id', first.id, '--expected-version', outline.version, '--section-id', 'sec:A#1', '--op', 'replace', '--content', 'task proposal'])
    assert.equal(staged.status, 'staged'); assert.equal(fs.readFileSync(note, 'utf8'), raw)
    await client.tool('doc_read', { path: back, task_id: second.id })
    await client.tool('search', { query: 'background', task_id: second.id })
    const created = await client.tool('doc_create', { path: fresh, content: '# Second task\nCreated by MCP', task_id: second.id })
    assert.equal(created.status, 'applied')
    await delay(150)
    assert.deepEqual(await c.evaluate(() => ({ focus: document.activeElement.className, text: document.querySelector('.cm-content').textContent, offset: getSelection().anchorOffset })), before)
    const overview = async () => { await c.click('[aria-label="空间总览 (Ctrl+Shift+A)"]'); await c.wait(() => !!document.querySelector('#space-overview')) }
    await overview(); await c.wait(id => !!document.querySelector(`[data-space-card="${id}"]`), first.id)
    assert.equal(await c.evaluate(() => document.querySelectorAll('[data-space-card]').length), 4)
    assert((await c.evaluate(id => document.querySelector(`[data-space-card="${id}"]`).textContent, first.id)).includes('待审阅'))
    await c.click(`[data-space-card="${first.id}"]`); await c.wait(() => document.querySelector('.agent-snapshot')?.textContent.includes('task proposal'))
    assert(!(await c.evaluate(() => document.querySelector('[aria-label="Agent 文档"]').textContent)).includes('background'))
    const inspected = await c.evaluate(() => document.querySelector('.agent-snapshot').textContent)
    await client.tool('doc_read', { path: fresh, task_id: second.id }); await delay(100)
    assert.equal(await c.evaluate(() => document.querySelector('.agent-snapshot').textContent), inspected)
    await client.tool('task_end', { task_id: first.id }); await c.wait(() => document.querySelector('[data-task-status]')?.textContent.includes('已结束 · 1 项待审阅'))
    cli(['doc', 'read', '--path', note, '--task-id', first.id], 'TASK_COMPLETED')
    cli(['doc', 'read', '--path', note]) // old clients remain compatible

    // Hold a real write probe at the UI boundary so running/cancelled is observable.
    // The CLI/MCP request, dispatcher, task membership and disk path remain real.
    await overview(); await c.click(`[data-space-card="${second.id}"]`)
    await c.wait(() => !!document.querySelector('[data-task-status]'))
    const binding = fs.readFileSync('frontend/bindings/github.com/lyone0x/kern/internal/service/agentservice.ts', 'utf8')
    const probeID = Number(binding.match(/function AnswerProbe[^]*?ByID\((\d+)/)[1])
    await c.evaluate(id => {
      window.taskOriginalFetch = window.fetch; window.taskProbeEvents = []
      window.fetch = async (...args) => {
        if (String(args[0]).includes('wails/runtime') && JSON.parse(args[1]?.body || '{}').args?.methodID === id) await new Promise(resolve => window.taskProbeEvents.push(resolve))
        return window.taskOriginalFetch(...args)
      }
    }, probeID)
    const pendingPath = path.join(notes, 'cancelled.md')
    const request = client.request('tools/call', { name: 'doc_create', arguments: { path: pendingPath, content: 'cancel me', task_id: second.id } })
    await c.wait(() => window.taskProbeEvents.length > 0 && document.querySelector('.space-entry')?.classList.contains('is-running'))
    const queueTask = cli(['task', 'create', '--name', '并发请求'])
    const queuedPath = path.join(notes, 'queued.md')
    const queued = client.request('tools/call', { name: 'doc_create', arguments: { path: queuedPath, content: 'queued', task_id: queueTask.id } })
    await c.wait(() => document.querySelector('.space-entry-count')?.textContent === '2')
    assert((await c.evaluate(() => document.querySelector('[data-task-status]').textContent)).includes('正在写入'))
    assert.equal(await c.evaluate(() => getComputedStyle(document.querySelector('.space-entry'), '::before').animationName), 'space-activity')
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    assert.equal(await c.evaluate(() => getComputedStyle(document.querySelector('.space-entry'), '::before').animationName), 'none')
    client.send({ method: 'notifications/cancelled', params: { requestId: request.id, reason: 'task cancellation test' } })
    const cancelled = await request.promise; assert(cancelled.error || cancelled.result?.isError)
    client.send({ method: 'notifications/cancelled', params: { requestId: queued.id, reason: 'cancel queued task' } })
    const queuedResult = await queued.promise; assert(queuedResult.error || queuedResult.result?.isError)
    assert(!fs.existsSync(queuedPath))
    await c.evaluate(() => { window.fetch = window.taskOriginalFetch; for (const resolve of window.taskProbeEvents) resolve() })
    await c.wait(() => !document.querySelector('.space-entry')?.classList.contains('is-running'))
    assert(!fs.existsSync(pendingPath))
    await c.wait(() => document.querySelector('[aria-label="Agent 操作流"]').textContent.includes('已取消'))
    await client.tool('doc_read', { path: back, task_id: second.id })
    await client.tool('doc_read', { path: path.join(notes, 'missing.md'), task_id: second.id }, 'NOT_FOUND')
    await c.wait(() => document.querySelector('[data-task-status]').textContent.includes('失败'))
    await client.tool('doc_read', { path: path.join(dir, 'outside.md'), task_id: second.id }, 'OUT_OF_WORKSPACE')
    const currentVersion = cli(['doc', 'outline', '--path', fresh, '--task-id', second.id]).version
    await client.tool('doc_patch_section', { path: fresh, section_id: 'sec:Second task#1', content: 'stale', op: 'replace', expected_version: 'sha256:old', task_id: second.id }, 'CONFLICT')
    assert.equal(cli(['doc', 'outline', '--path', fresh, '--task-id', second.id]).version, currentVersion)
    await client.tool('doc_read', { path: back, task_id: second.id }); await client.tool('task_end', { task_id: second.id })
    await c.wait(() => document.querySelector('[data-task-status]').textContent === '已完成')
    await overview(); await c.screenshot(path.resolve('frontend/test-results/tasks08-light.png'))
    await c.click('[aria-label="切换深色"]'); await c.screenshot(path.resolve('frontend/test-results/tasks08-dark.png'))
    await c.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 768, deviceScaleFactor: 1, mobile: false })
    assert.equal(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await c.screenshot(path.resolve('frontend/test-results/tasks08-narrow.png'))
    await c.send('Emulation.clearDeviceMetricsOverride')
    await c.click('[data-space-card="editor"]'); await c.wait(() => !document.querySelector('#space-overview'))
    assert.equal(fs.readFileSync(note, 'utf8'), raw)
    await c.wait(() => !!document.querySelector('[data-agent-review]')); await button('保留当前', '[data-agent-review]')
    await c.wait(() => !document.querySelector('[data-agent-review]'))
    await c.key('s', 'KeyS', 83, 2); await c.wait(() => document.querySelector('.status-path [role="status"]')?.textContent === '已保存')
    assert(fs.readFileSync(note,'utf8').includes('TASK_PRIVATE_DRAFT'))
    const history = fs.readFileSync(path.join(data, 'agent/history.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
    assert(history.some(r => r.taskId === second.id && r.action === 'search'))
    assert(history.some(r => r.taskId === second.id && r.status === 'cancelled'))
    assert.equal(new Set(history.map(r => r.id)).size, history.length)
    assert.deepEqual(await c.evaluate(() => window.taskRPCErrors), [], 'task status and inspection must remain readable while calls are running')
    let offlineTask
    c = await restart(async () => {
      assert.equal(cli(['workspace', 'info']).mode, 'offline')
      offlineTask = cli(['task', 'create', '--name', '无头整理'])
      const read = await client.tool('doc_outline', { path: back, task_id: offlineTask.id })
      await client.tool('doc_patch_section', { path: back, section_id: 'sec:Other#1', op: 'replace', content: 'offline task body', expected_version: read.version, task_id: offlineTask.id })
      assert.equal(cli(['workspace', 'info']).mode, 'offline', 'task commands must not launch a GUI')
      assert(fs.readFileSync(back, 'utf8').includes('offline task body'))
      assert((await client.tool('task_list')).some(task => task.id === offlineTask.id))
    })
    await overview(); await c.wait(id => !!document.querySelector(`[data-space-card="${id}"]`), offlineTask.id)
    assert((await c.evaluate(id => document.querySelector(`[data-space-card="${id}"]`).textContent, offlineTask.id)).includes('已中断'))
    await c.click(`[data-space-card="${offlineTask.id}"]`); await c.wait(() => document.querySelector('.agent-snapshot')?.textContent.includes('offline task body'))
    assert.equal(await c.evaluate(() => !!document.querySelector('.space-entry.is-running')), false)
    await client.tool('doc_read', { path: back, task_id: offlineTask.id }); await c.wait(() => document.querySelector('[data-task-status]')?.textContent === '等待下一步')
    await client.tool('task_end', { task_id: offlineTask.id }); await c.wait(() => document.querySelector('[data-task-status]')?.textContent === '已完成')
    console.log('PASS task CLI/MCP: create/rename/end, grouped read/search/write, draft staged, no focus or task hijack, two actual concurrent calls/cancel/failure/next call, reduced motion, old clients, scope/version protection, audit ownership, offline CLI/MCP and restored interrupted task')
  } finally {
    await c.evaluate(() => { if (window.taskOriginalFetch) window.fetch = window.taskOriginalFetch; for (const resolve of window.taskProbeEvents ?? []) resolve() }).catch(() => {})
    await client.close()
  }
})
