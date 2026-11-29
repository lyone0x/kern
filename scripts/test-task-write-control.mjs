import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktop } from './test-support/desktop.mjs'
import { mcpClient } from './test-support/mcp-client.mjs'

await desktop(9270, async ({ c, cli, dir, notes, note, fresh, raw, button, delay }) => {
  const client = await mcpClient(path.join(dir, 'kern-cli.exe'))
  const bindings = fs.readFileSync('frontend/bindings/github.com/lyone0x/kern/internal/service/agentservice.ts', 'utf8')
  const methodID = name => Number(bindings.match(new RegExp(`function ${name}[^]*?ByID\\((\\d+)`))[1])
  const taskA = cli(['task', 'create', '--name', '修订章节']), taskB = await client.tool('task_create', { name: '核对内容' })
  const enter = async id => {
    await c.click('[aria-label="空间总览 (Ctrl+Shift+A)"]'); await c.wait(() => !!document.querySelector('#space-overview'))
    await c.click(`[data-space-card="${id}"]`); await c.wait(() => !document.querySelector('#space-overview'))
  }
  const menu = async () => { await c.click('[aria-label="任务写入控制"]'); await c.wait(() => !!document.querySelector('.popover [role="menuitem"]')) }
  const toggle = async (label, after) => { await button(label, '.popover'); await c.wait(text => [...document.querySelectorAll('.popover [role="menuitem"]')].some(b => b.textContent === text && !b.disabled), after) }
  const closeMenu = async () => { await c.key('Escape', 'Escape', 27); await c.wait(() => !document.querySelector('.popover')) }
  const response = async (request, code) => {
    const result = await request.promise; assert(!result.error, JSON.stringify(result)); const value = JSON.parse(result.result.content[0].text)
    assert.equal(value.error?.code, code, JSON.stringify(value))
  }
  const hold = async name => c.evaluate(id => {
    window.controlOriginalFetch = window.fetch; window.controlHeld = []; window.controlCount = 0
    window.fetch = async (...args) => {
      if (String(args[0]).includes('wails/runtime') && JSON.parse(args[1]?.body || '{}').args?.methodID === id) {
        window.controlCount++; await new Promise(resolve => window.controlHeld.push(resolve))
      }
      return window.controlOriginalFetch(...args)
    }
  }, methodID(name))
  const release = async () => c.evaluate(() => { window.fetch = window.controlOriginalFetch; for (const resolve of window.controlHeld) resolve() })
  try {
    await enter(taskA.id); await menu(); await toggle('暂停此任务写入', '恢复此任务写入')
    const blocked = path.join(notes, 'blocked.md')
    cli(['doc', 'create', '--path', blocked, '--task-id', taskA.id, '--content', 'no'], 'TASK_PAUSED'); assert(!fs.existsSync(blocked))
    await client.tool('doc_read', { path: note, task_id: taskA.id })
    await client.tool('search', { query: 'human', task_id: taskA.id })
    const first = await client.tool('doc_create', { path: fresh, content: '# Shared\nfirst task result\n', task_id: taskB.id })
    assert.equal(first.status, 'applied')
    await toggle('暂停全部写入', '恢复全部写入'); await toggle('恢复此任务写入', '暂停此任务写入')
    cli(['doc', 'create', '--path', blocked, '--task-id', taskA.id], 'AGENT_PAUSED')
    await client.tool('doc_create', { path: blocked, content: 'no', task_id: taskB.id }, 'AGENT_PAUSED')
    await client.tool('doc_read', { path: note, task_id: taskB.id })
    await toggle('恢复全部写入', '暂停全部写入'); await closeMenu()
    console.log('PASS per-task/global pause composition; reads/search continue and other task writes')

    // Two actual queued requests; pause must finish while the first UI probe waits.
    await hold('AnswerProbe')
    const waiting = path.join(notes, 'waiting.md'), queued = path.join(notes, 'queued.md')
    const one = client.request('tools/call', { name: 'doc_create', arguments: { path: waiting, content: 'never written', task_id: taskB.id } })
    await c.wait(() => window.controlCount > 0)
    const two = client.request('tools/call', { name: 'doc_create', arguments: { path: queued, content: 'never written', task_id: taskA.id } })
    await c.wait(() => document.querySelector('.space-entry-count')?.textContent === '2')
    await menu(); await toggle('暂停全部写入', '恢复全部写入'); await release()
    await response(one, 'AGENT_PAUSED'); await response(two, 'AGENT_PAUSED')
    assert(!fs.existsSync(waiting)); assert(!fs.existsSync(queued))
    await toggle('恢复全部写入', '暂停全部写入'); await closeMenu()
    await client.tool('doc_read', { path: note, task_id: taskA.id })
    console.log('PASS pause takes effect before UI probe/queued commits without waiting for the write lane')

    // Shared versioning: B's new result prevents A from publishing its stale version.
    const base = cli(['doc', 'outline', '--path', fresh, '--task-id', taskA.id])
    const changed = cli(['doc', 'patch', '--path', fresh, '--section-id', 'sec:Shared#1', '--op', 'replace', '--content', 'newer version', '--expected-version', base.version, '--task-id', taskA.id])
    await client.tool('doc_patch_section', { path: fresh, section_id: 'sec:Shared#1', op: 'replace', content: 'stale overwrite', expected_version: base.version, task_id: taskB.id }, 'CONFLICT')
    assert(fs.readFileSync(fresh, 'utf8').includes('newer version'))
    await enter(taskB.id); await c.wait(id => !!document.querySelector(`[data-activity="${id}"]`), first.activityId)
    await c.evaluate(id => document.querySelector(`[data-activity="${id}"]`).parentElement.querySelector('[aria-label="撤回这次操作"]').click(), first.activityId)
    await c.wait(() => document.querySelector('.toast')?.textContent.includes('磁盘版本'))
    assert(fs.readFileSync(fresh, 'utf8').includes('newer version'))
    // A deliberate human rollback still works while Agent writes are paused.
    await enter(taskA.id); await menu(); await toggle('暂停全部写入', '恢复全部写入'); await closeMenu()
    await c.wait(id => !!document.querySelector(`[data-activity="${id}"]`), changed.activityId)
    await c.evaluate(id => document.querySelector(`[data-activity="${id}"]`).parentElement.querySelector('[aria-label="撤回这次操作"]').click(), changed.activityId)
    for (let i = 0; i < 80 && !fs.readFileSync(fresh, 'utf8').includes('first task result'); i++) await delay(50)
    assert(fs.readFileSync(fresh, 'utf8').includes('first task result'))
    await menu(); await toggle('恢复全部写入', '暂停全部写入'); await closeMenu()
    console.log('PASS cross-task stale writes/rollback refused; human rollback keeps version protection')

    await enter('editor'); await c.wait(() => !!document.querySelector('.ProseMirror'))
    await c.key('/', 'Slash', 191, 2); await c.wait(() => !!document.querySelector('.source-editor .cm-content'))
    await c.evaluate(() => document.querySelector('.source-editor .cm-content').focus()); await c.key('End', 'End', 35, 2); await c.text('HUMAN_DRAFT')
    const version = cli(['doc', 'outline', '--path', note]).version
    const patch = (id, text) => cli(['doc', 'patch', '--path', note, '--section-id', 'sec:A#1', '--op', 'replace', '--content', text, '--expected-version', version, '--task-id', id])
    const pa = patch(taskA.id, 'alpha'), pb = patch(taskB.id, 'beta'); assert.equal(pa.status, 'staged'); assert.equal(pb.status, 'staged')
    await c.wait(id => document.querySelector('[data-agent-review]')?.dataset.agentReview === id, pa.activityId)
    assert((await c.evaluate(() => document.querySelector('[data-agent-review]').textContent)).includes('修订章节'))
    assert.equal(fs.readFileSync(note, 'utf8'), raw)
    await hold('MergePatch'); await button('接受', '[data-agent-review]'); await c.wait(() => window.controlCount > 0)
    await c.evaluate(() => document.querySelector('.source-editor .cm-content').focus()); await c.key('End', 'End', 35, 2); await c.text('_LATE_INPUT')
    await release(); await c.wait(() => document.querySelector('[data-agent-review]')?.textContent.includes('草稿已变化'))
    assert((await c.evaluate(() => document.querySelector('.source-editor').textContent)).includes('HUMAN_DRAFT_LATE_INPUT'))
    assert.equal(fs.readFileSync(note, 'utf8'), raw)
    await button('接受', '[data-agent-review]'); await c.wait(id => document.querySelector('[data-agent-review]')?.dataset.agentReview === id, pb.activityId)
    assert((await c.evaluate(() => document.querySelector('.source-editor').textContent)).includes('alpha'))
    assert.equal(fs.readFileSync(note, 'utf8'), raw)
    await button('接受', '[data-agent-review]'); await c.wait(() => document.querySelector('[data-agent-review]')?.textContent.includes('同一处'))
    assert((await c.evaluate(() => document.querySelector('.source-editor').textContent)).includes('alpha'))
    await enter(taskB.id); await c.wait(() => document.querySelector('.agent-snapshot')?.textContent.includes('beta'))
    await enter('editor'); await button('保留当前', '[data-agent-review]'); await c.wait(() => !document.querySelector('[data-agent-review]'))
    await c.key('s', 'KeyS', 83, 2); await c.wait(() => document.querySelector('[role="status"]')?.textContent === '已保存')
    const saved = fs.readFileSync(note, 'utf8'); assert(saved.includes('alpha')); assert(saved.includes('HUMAN_DRAFT_LATE_INPUT')); assert(!saved.includes('beta'))
    await enter(taskB.id); await client.tool('doc_open_in_ui', { path: fresh, task_id: taskB.id }); await c.wait(() => document.querySelector('.agent-snapshot')?.textContent.includes('first task result'))
    await menu(); await c.screenshot(path.resolve('frontend/test-results/tasks09-control.png')); await closeMenu()
    await c.click('[aria-label="切换深色"]'); await c.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 768, deviceScaleFactor: 1, mobile: false })
    await c.wait(() => !document.querySelector('.pane-scrim.visible'))
    await menu(); assert.equal(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.popover [role="menuitem"]')].every(b => b.getBoundingClientRect().height === 28)), true)
    await c.screenshot(path.resolve('frontend/test-results/tasks09-narrow-dark.png')); await closeMenu(); await enter('editor')
    console.log('PASS task proposals retain baselines, late typing preserved, accept draft only, conflicting proposal retains both, explicit save')
  } finally {
    await c.evaluate(() => { if (window.controlOriginalFetch) window.fetch = window.controlOriginalFetch; for (const resolve of window.controlHeld ?? []) resolve() }).catch(() => {})
    await client.close()
  }
}, { raw: '# A\noriginal\n\n# B\nlast\n' })
