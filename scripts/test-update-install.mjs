import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { clickControl } from './test-support/desktop-actions.mjs'
import { requestUpdateConfirmation } from './test-support/update-confirmation.mjs'

const sourceRoot = path.resolve(process.env.KERN_TEST_SOURCE_ROOT ?? fileURLToPath(new URL('../', import.meta.url)))
const { mcpClient } = await import(pathToFileURL(path.join(sourceRoot, 'scripts/test-support/mcp-client.mjs')).href)
const { connect } = createRequire(import.meta.url)(path.join(sourceRoot, 'scripts/test-support/desktop-cdp.cjs'))
const fixture = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const { work, app, shell, report, scope, versions, packages } = fixture
assert(/^[a-f\d]{8}$/.test(scope) && path.basename(work) === `kern-update-install-${scope}`)
const [previous, next] = versions
const port = 9274
const native = path.resolve('scripts/test-support/update-install.ps1')
const reg = `HKCU\\Software\\KernInstallerTest\\${scope}`
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const run = (file, args) => {
  const result = spawnSync(file, args, { windowsHide: true, encoding: 'utf8', timeout: 60000 })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return result.stdout
}
function owners() {
  const result = JSON.parse(run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', native, '-Action', 'processes', '-Path', work]) || '[]')
  return Array.isArray(result) ? result : [result]
}
async function until(test, label, timeout = 20000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { if (await test()) return; await delay(80) }
  throw Error(label)
}
async function connected(timeout = 30000) {
  let result
  await until(async () => {
    try { result = await connect(port); await result.wait(() => !!document.querySelector('.ProseMirror,.source-editor .cm-content')); return true }
    catch { result?.close(); return false }
  }, 'Owned editor did not reopen', timeout)
  return result
}
let bytes = fs.readFileSync(packages[1])
const name = path.basename(packages[1])
const server = http.createServer((req, res) => {
  if (req.url.endsWith('/latest')) {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ tag_name: `v${next}`, draft: false, prerelease: false, html_url: `https://github.com/lyone0x/kern/releases/tag/v${next}`, assets: [{ name, size: bytes.length, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), browser_download_url: `https://github.com/lyone0x/kern/releases/download/v${next}/${name}` }] }))
  } else res.end(bytes)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const outcomes = []
let c, proc, client, lock, lockSignal, ok = false
function uninstall() {
  if (fs.existsSync(path.join(app, 'uninstall.exe')) && fs.existsSync(path.join(app, 'kern.exe'))) run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', native, '-Action', 'uninstall', '-Path', path.join(app, 'uninstall.exe'), '-Target', app])
}
try {
  for (const scenario of ['success', 'copy-failure', 'interrupted', 'not-ready']) {
    bytes = fs.readFileSync(scenario === 'not-ready' ? fixture.crashPackage : packages[1])
    uninstall()
    run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', native, '-Action', 'setup', '-Path', packages[0], '-Target', app])
    const data = path.join(work, scenario), notes = path.join(data, 'Notes')
    fs.rmSync(data, { recursive: true, force: true })
    fs.mkdirSync(notes, { recursive: true })
    const note = path.join(notes, 'human.md'), back = path.join(notes, 'second.md')
    fs.writeFileSync(note, '# Update test\noriginal\n'); fs.writeFileSync(back, '# Other\nsecond\n')
    const originalConfig = { roots: [notes], autoSave: false, checkUpdates: false, theme: 'dark', width: 'wide' }
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify(originalConfig))
    fs.writeFileSync(path.join(data, 'session.json'), JSON.stringify({ tabs: [note, back], activePath: note, collapsedRoots: [notes] }))
    // Exercise a prior decision to omit the optional desktop shortcut.
    run('reg.exe', ['add', reg, '/v', 'DesktopShortcut', '/t', 'REG_DWORD', '/d', '0', '/f'])
    fs.rmSync(path.join(shell, 'Desktop/Kern.lnk'), { force: true })
    const installedFiles = () => Object.fromEntries(fs.readdirSync(app, { recursive: true }).filter(p => fs.statSync(path.join(app, p)).isFile()).sort().map(p => [p, hash(path.join(app, p))]))
    const originalFiles = installedFiles(), originalExe = hash(path.join(app, 'kern.exe')), originalNote = hash(note), originalBackground = hash(back)
    const env = { ...process.env, KERN_TEST_UPDATE_ENDPOINT: `http://127.0.0.1:${server.address().port}`, KERN_TEST_UPDATE_KIND: 'installed', KERN_TEST_INSTALL_SCOPE: scope,
      KERN_TEST_UPDATE_CHECKPOINT: scenario === 'copy-failure' ? 'before-install' : scenario === 'interrupted' ? 'after-install' : '' }
    const launch = () => spawn(path.join(app, 'kern.exe'), ['--data-dir', data, '--debug-port', String(port)], { env, cwd: app, stdio: 'ignore' })
    proc = launch(); c = await connected()
    const integrity = pid => Number(run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('scripts/test-support/process-integrity.ps1'), '-OwnerId', String(pid)]).trim())
    const originalIntegrity = integrity(proc.pid)
    const cli = (args, code) => {
      const result = spawnSync(path.join(app, 'kern-cli.exe'), ['cli', ...args], { env, encoding: 'utf8', windowsHide: true, timeout: 20000 })
      const parsed = JSON.parse(result.stdout)
      if (code) { assert.equal(parsed.ok, false, result.stdout); assert.equal(parsed.error.code, code); return parsed.error }
      assert.equal(result.status, 0, result.stdout + result.stderr); assert.equal(parsed.ok, true); return parsed.data
    }
    const button = label => clickControl(c, { text: label })
    const about = async () => { if (!await c.evaluate(() => !!document.querySelector('.about-popover'))) await clickControl(c, { selector: '[data-popover-anchor="about"]' }) }
    const confirmUpdate = () => requestUpdateConfirmation(c, {
      request: async () => {
        // A new request must observe its own response, not a toast from the
        // preceding intentional checksum/CLI/read-only failure.
        if (await c.evaluate(() => !!document.querySelector('.toast'))) {
          await clickControl(c, { selector: '[aria-label="关闭提示"]' })
          await c.wait(() => !document.querySelector('.toast'))
        }
        await about(); await button('重启并更新')
      },
      assertPreserved: async () => {
        assert.equal(proc.exitCode, null, 'A deferred update must keep the editor running')
        assert.equal(hash(note), originalNote, 'A deferred update must not save the draft')
        assert((await c.evaluate(() => document.querySelector('.source-editor').textContent)).includes('saved upgrade draft'))
      },
    })
    const jobs = () => fs.readdirSync(path.join(data, 'updates')).filter(x => x.startsWith('install-')).map(x => ({ work: path.join(data, 'updates', x), ...JSON.parse(fs.readFileSync(path.join(data, 'updates', x, 'job.json'), 'utf8')) }))
    let task, proposal
    if (scenario === 'success') {
      await c.key('/', 'Slash', 191, 2); await c.wait(() => !!document.querySelector('.source-editor .cm-content'))
      await c.evaluate(() => document.querySelector('.source-editor .cm-content').focus()); await c.key('End', 'End', 35, 2); await c.text('saved upgrade draft')
      task = cli(['task', 'create', '--name', '更新后审阅'])
      const read = cli(['doc', 'outline', '--path', note, '--task-id', task.id])
      proposal = cli(['doc', 'patch', '--path', note, '--task-id', task.id, '--section-id', 'sec:Update test#1', '--op', 'replace', '--content', 'proposal after upgrade', '--expected-version', read.version])
      assert.equal(proposal.status, 'staged'); assert.equal(hash(note), originalNote)
      await c.wait(id => document.querySelector('[data-agent-review]')?.dataset.agentReview === id, proposal.activityId)
      await c.click('[aria-label="空间总览 (Ctrl+Shift+A)"]'); await c.wait(() => !!document.querySelector('#space-overview'))
      await c.click(`[data-space-card="${task.id}"]`); await c.wait(() => !document.querySelector('#space-overview'))
      await c.click('[aria-label="任务写入控制"]'); await button('暂停此任务写入'); await button('暂停全部写入')
      await c.wait(() => [...document.querySelectorAll('.popover button')].some(b => b.textContent === '恢复全部写入' && !b.disabled))
      await c.key('Escape', 'Escape', 27)
      await c.click('[aria-label="空间总览 (Ctrl+Shift+A)"]'); await c.wait(() => !!document.querySelector('#space-overview')); await c.click('[data-space-card="editor"]')
      await c.wait(() => !document.querySelector('#space-overview'))
    }
    await about(); await button('检查更新'); await c.wait(() => document.querySelector('[data-update-state]')?.dataset.updateState === 'available')
    await button('下载安装包'); await c.wait(() => document.querySelector('[data-update-state]')?.dataset.updateState === 'ready')
    if (scenario === 'success') {
      client = await mcpClient(path.join(app, 'kern-cli.exe'))
      await button('重启并更新'); await c.wait(() => document.body.textContent.includes('CLI/MCP'))
      assert.equal(proc.exitCode, null); assert(!await c.evaluate(() => !!document.querySelector('.dialog-actions')))
      await client.close(); client = undefined
      const file = path.join(data, 'updates', name), valid = fs.readFileSync(file)
      const altered = Buffer.from(valid); altered[Math.floor(altered.length / 2)] ^= 1
      fs.writeFileSync(file, altered); assert.equal(fs.statSync(file).size, valid.length)
      await button('重启并更新'); await c.wait(() => document.querySelector('[data-update-state]')?.dataset.updateState === 'error'); assert.equal(proc.exitCode, null)
      fs.writeFileSync(file, valid); await button('下载安装包'); await c.wait(() => document.querySelector('[data-update-state]')?.dataset.updateState === 'ready')
      await confirmUpdate()
      cli(['doc', 'create', '--path', path.join(notes, 'must-not-exist.md')], 'UPDATE_BUSY')
      const busyMcp = spawnSync(path.join(app, 'kern-cli.exe'), ['mcp'], { env, encoding: 'utf8', windowsHide: true, timeout: 10000 })
      assert.equal(busyMcp.status, 2); assert.equal(busyMcp.stdout, ''); assert(busyMcp.stderr.trim())
      await button('取消'); assert(!fs.existsSync(path.join(notes, 'must-not-exist.md')))
      assert((await c.evaluate(() => document.querySelector('.source-editor').textContent)).includes('saved upgrade draft'))
      // A real read-only destination must stop the close/install flow.
      fs.chmodSync(note, 0o444)
      await confirmUpdate(); await button('保存')
      await c.wait(() => !!document.querySelector('.dialog-body [role="alert"]')); assert.equal(proc.exitCode, null); assert.equal(hash(note), originalNote)
      await button('取消'); fs.chmodSync(note, 0o644)
      await confirmUpdate()
      await c.screenshot(path.join(report, 'save-before-update.png')); await button('保存')
    } else await button('重启并更新')
    await until(() => proc.exitCode !== null, 'Original window did not exit'); assert.equal(proc.exitCode, 0)
    const committedNote = hash(note)
    c.close(); c = undefined
    let job
    if (scenario === 'copy-failure' || scenario === 'interrupted') {
      await until(() => { job = jobs().find(x => fs.existsSync(path.join(x.work, 'checkpoint'))); return job }, 'Installer checkpoint not reached')
      if (scenario === 'copy-failure') {
        lockSignal = path.join(data, 'locked')
        lock = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', native, '-Action', 'lock', '-Path', path.join(app, 'skills/kern/SKILL.md'), '-Signal', lockSignal], { stdio: 'ignore', windowsHide: true })
        await until(() => fs.existsSync(lockSignal), 'Fixture could not lock destination')
        fs.writeFileSync(path.join(job.work, 'continue'), 'go')
      } else {
        const helper = owners().find(x => x.ExecutablePath === path.join(job.work, 'helper.exe'))
        assert(helper, 'Owned helper missing'); process.kill(helper.ProcessId)
        await until(() => !owners().some(x => x.ProcessId === helper.ProcessId), 'Interrupted helper did not exit')
        proc = launch()
      }
    }
    c = await connected(scenario === 'not-ready' ? 90000 : 30000)
    await until(() => {
      job = jobs().find(x => x.phase === (scenario === 'success' ? 'completed' : 'failed'))
      const failed = jobs().find(x => x.phase === 'restore-failed')
      if (failed) throw Error(JSON.stringify(failed))
      return job
    }, 'Installation outcome not confirmed')
    if (scenario === 'not-ready') assert(job.message.includes('确认启动'), JSON.stringify(job))
    const expected = scenario === 'success' ? next : previous
    assert.equal(JSON.parse(run(path.join(app, 'kern-cli.exe'), ['--version'])).data.version, expected)
    const reopened = owners().find(x => x.ExecutablePath === path.join(app, 'kern.exe'))
    assert(reopened, 'Owned reopened GUI missing')
    assert.equal(integrity(reopened.ProcessId), originalIntegrity, 'Updater changed process integrity level')
    assert.equal(cli(['workspace', 'info']).mode, 'online', 'Normal CLI must reach restarted desktop')
    if (originalIntegrity === 8192) console.log('PASS restarted GUI: Medium Integrity and normal CLI Named Pipe connection')
    else console.log(`LIMIT integrity: launching test process has RID ${originalIntegrity}; elevation unchanged, Medium Integrity not verified`)
    await about(); assert.equal(await c.evaluate(() => document.querySelector('.about-brand span').textContent), expected)
    assert(!fs.existsSync(path.join(shell, 'Desktop/Kern.lnk'))); assert(fs.existsSync(path.join(shell, 'Programs/Kern/Kern.lnk')))
    assert.match(run('reg.exe', ['query', reg, '/v', 'Language']), /2052/)
    await c.key('Escape', 'Escape', 27)
    const recoveredConfig = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8'))
    for (const [key, value] of Object.entries(originalConfig)) assert.deepEqual(recoveredConfig[key], value, `Preference changed: ${key}`)
    const recoveredSession = JSON.parse(fs.readFileSync(path.join(data, 'session.json'), 'utf8'))
    assert.deepEqual(recoveredSession.tabs, [note, back]); assert.equal(recoveredSession.activePath, note)
    assert.equal(await c.evaluate(() => document.documentElement.dataset.theme), 'dark')
    assert.equal(hash(note), committedNote, 'Installation changed the last explicitly saved draft')
    assert.equal(hash(back), originalBackground); assert.deepEqual(fs.readdirSync(notes).sort(), ['human.md', 'second.md'])
    if (scenario === 'success') {
      assert(fs.readFileSync(note, 'utf8').includes('saved upgrade draft'))
      await c.wait(id => document.querySelector('[data-agent-review]')?.dataset.agentReview === id, proposal.activityId)
      assert(cli(['task', 'list']).some(t => t.id === task.id && t.paused))
      cli(['doc', 'create', '--path', path.join(notes, 'still-paused.md')], 'AGENT_PAUSED')
      assert(!fs.existsSync(path.join(notes, 'still-paused.md')))
      // Saving the human draft changes the proposal's base; it must be refused.
      await button('接受'); await c.wait(() => document.querySelector('[data-agent-review]')?.textContent.includes('磁盘版本'))
      assert(!fs.readFileSync(note, 'utf8').includes('proposal after upgrade'))
      await c.screenshot(path.join(report, 'proposal-restored.png'))
      await button('保留当前'); await c.wait(() => !document.querySelector('[data-agent-review]'))
    } else {
      assert.equal(hash(path.join(app, 'kern.exe')), originalExe); assert.equal(hash(note), originalNote)
      assert.deepEqual(installedFiles(), originalFiles, 'Rollback must restore every original installed file')
      assert((await c.evaluate(() => document.querySelector('.ProseMirror,.source-editor').textContent)).includes('original'))
      await c.screenshot(path.join(report, `${scenario}-restored.png`))
    }
    await c.click('button.window-close'); c.close(); c = undefined
    await until(() => !owners().some(x => x.ExecutablePath === path.join(app, 'kern.exe') || x.ExecutablePath === path.join(job.work, 'helper.exe')), 'Owned GUI/helper remained')
    if (lock) { fs.writeFileSync(lockSignal + '.release', 'go'); await until(() => lock.exitCode !== null, 'Lock fixture remained'); lock = undefined }
    // A normal later launch prunes only known backup files, retaining outcomes.
    proc = launch(); c = await connected()
    assert(!fs.existsSync(path.join(job.work, 'backup/kern.exe'))); assert(!fs.existsSync(path.join(job.work, 'helper.exe')))
    assert(!fs.existsSync(path.join(data, 'updates', name)), 'Completed update package cache was not removed')
    await c.click('button.window-close'); c.close(); c = undefined
    await until(() => proc.exitCode !== null, 'Cleanup-check GUI remained'); assert.equal(proc.exitCode, 0)
    outcomes.push({ scenario, expected, phase: job.phase, confirmedPID: job.confirmedPID, programSHA256: hash(path.join(app, 'kern.exe')), noteSHA256: hash(note) })
    console.log(`PASS ${scenario}: version ${expected}, original notes/session/preferences, proposal protection and bounded backup cleanup`)
    uninstall()
    assert(fs.existsSync(note)); assert(!fs.existsSync(path.join(app, 'kern.exe')))
  }
  fs.writeFileSync(path.join(report, 'results.json'), JSON.stringify(outcomes, null, 2)); ok = true
} catch (error) {
  if (c) {
    try {
      const state = await c.evaluate(() => ({ text: document.body.innerText, focus: document.activeElement?.outerHTML }))
      fs.writeFileSync(path.join(report, 'failure.json'), JSON.stringify({ error: String(error), state }, null, 2))
      await c.screenshot(path.join(report, 'failure.png'))
    } catch { /* Preserve the original failure if the old window already exited. */ }
  }
  throw error
} finally {
  if (client) await client.close().catch(() => {})
  if (lockSignal) fs.writeFileSync(lockSignal + '.release', 'go')
  c?.close()
  for (const owned of owners()) { try { process.kill(owned.ProcessId) } catch {} }
  await delay(350)
  uninstall()
  server.closeAllConnections(); server.close()
  if (ok) await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 })
  else console.error('Retained isolated update evidence:', work)
}
