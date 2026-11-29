import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { desktop } from './test-support/desktop.mjs'

const attributes = fileURLToPath(new URL('./test-support/hidden-attributes.ps1', import.meta.url))
const hide = (name, hidden = true) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', attributes, '-Path', name, '-Action', hidden ? 'hide' : 'show'], { windowsHide: true })
const config = {}
const marker = 'discovery-needle'
const visible = ['build/build.md', 'dist/dist.MD', 'node_modules/modules.markdown', 'nested/sub/nested.md']
const hidden = ['.secret.md', '.folder/dot-folder.md', 'private/windows-hidden.md', 'hidden-file.md']
const portablePaths = items => items.map(f => f.path.replaceAll('\\', '/')).sort()

async function mcpInventory(exe) {
  const child = spawn(exe, ['mcp'], { windowsHide: true, stdio: 'pipe' }), exited = once(child, 'close')
  let id = 0, stderr = ''; const pending = new Map()
  child.stderr.on('data', x => { stderr += x })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  lines.on('line', line => { const message = JSON.parse(line); pending.get(message.id)?.(message) })
  const send = (method, params, notify = false) => {
    if (notify) { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); return }
    const requestId = ++id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('MCP timeout ' + stderr)), 15000)
      pending.set(requestId, message => { clearTimeout(timer); pending.delete(requestId); resolve(message) })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n')
    })
  }
  try {
    const init = await send('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'discovery-test', version: '1' } })
    assert(init.result); send('notifications/initialized', {}, true)
    const response = await send('tools/call', { name: 'list_files', arguments: {} })
    assert(!response.error && !response.result.isError, JSON.stringify(response))
    const envelope = JSON.parse(response.result.content[0].text); assert(envelope.ok)
    child.stdin.end(); const [code] = await exited; assert.equal(code, 0, stderr)
    return envelope.data
  } finally { lines.close(); if (child.exitCode === null) { child.kill(); await exited } }
}

await desktop(9267, async ({ c: original, dir, notes, data, note, cli, delay, restart }) => {
  let c = original
  const tree = () => c.evaluate(() => [...document.querySelectorAll('[data-tree-path]')].map(e => e.dataset.treePath))
  const row = name => `[data-tree-path="${path.join(notes, name).replaceAll('\\', '\\\\')}"]`
  const waitRow = async (name, present = true) => c.wait(({ p, present }) => !![...document.querySelectorAll('[data-tree-path]')].find(e => e.dataset.treePath === p) === present, { p: path.join(notes, name), present })
  const toggle = async show => {
    await c.click('[aria-label="Notes 操作"]')
    await c.wait(() => !!document.querySelector('[role="menuitemcheckbox"]'))
    assert.equal(await c.evaluate(() => document.querySelectorAll('[role="menuitemcheckbox"]').length), 1)
    const checked = await c.evaluate(() => document.querySelector('[role="menuitemcheckbox"]').getAttribute('aria-checked') === 'true')
    assert.equal(checked, !show)
    // Checkbox participates in the same menu keyboard navigation as ordinary commands.
    await c.key('End', 'End', 35); await c.key('ArrowUp', 'ArrowUp', 38)
    assert.equal(await c.evaluate(() => document.activeElement.getAttribute('role')), 'menuitemcheckbox')
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' })
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await c.click('[aria-label="Notes 操作"]')
    await c.wait(show => { const check = document.querySelector('[role="menuitemcheckbox"]'); return check && !check.disabled && (check.getAttribute('aria-checked') === 'true') === show }, show)
    await c.key('Escape', 'Escape', 27)
    await waitRow('.folder', show)
    assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8')).showHidden, show)
  }
  const search = async (full, text) => {
    await c.key('Escape', 'Escape', 27)
    await c.key(full ? 'F' : 'p', full ? 'KeyF' : 'KeyP', full ? 70 : 80, full ? 10 : 2)
    await c.wait(() => !!document.querySelector('input[role="combobox"]'))
    await c.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await c.evaluate(value => { const input = document.querySelector('input[role="combobox"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }, text)
    await c.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await c.wait(value => document.querySelector('input[role="combobox"]')?.value === value && document.querySelector('.search-results')?.getAttribute('aria-busy') === 'false', text)
    const result = await c.evaluate(() => [...document.querySelectorAll('.search-result')].map(e => e.title))
    assert(!(await c.evaluate(() => document.querySelector('.search-message')?.textContent ?? '')).includes('失败'))
    console.log('Search', full ? 'content' : 'filename', text, result)
    await c.key('Escape', 'Escape', 27)
    return result
  }
  const expected = show => [...visible, ...(show ? hidden : [])].map(x => path.join(notes, x)).sort()
  const discovered = () => cli(['files', 'list']).filter(f => f.path.startsWith(notes + path.sep) && ![note, path.join(notes, 'background.md')].includes(f.path))
  await waitRow('build'); for (const name of ['empty', 'assets', 'node_modules', 'dist']) await waitRow(name)
  const paths = await tree(); assert(paths.some(p => p.endsWith('.mounted-root'))); assert(paths.some(p => p.endsWith('HiddenMounted')))
  for (const name of ['.folder', '.secret.md', 'private', 'hidden-file.md', 'image.png']) await waitRow(name, false)
  assert.deepEqual(discovered().map(f => f.path).sort(), expected(false))
  assert.equal((await search(true, marker)).length, visible.length + 2)
  assert.equal((await search(false, 'windows-hidden')).length, 0)
  // A loaded image in a hidden resource directory refreshes without touching Markdown.
  fs.writeFileSync(path.join(notes, '.assets', 'fixture.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="45"><rect width="90" height="45" fill="green"/></svg>')
  await c.wait(() => document.querySelector('.kern-image img')?.naturalWidth === 90)
  assert.equal(await c.evaluate(() => !!document.querySelector('.dirty-dot')), false)
  await c.click(row('assets')); await c.wait(() => [...document.querySelectorAll('.empty-directory')].some(e => e.textContent === '没有可显示的 Markdown'))
  const before = fs.readFileSync(note)
  await toggle(true)
  for (const name of ['.folder', '.secret.md', 'private', 'hidden-file.md']) await waitRow(name)
  assert.equal(await c.evaluate(() => {
    const reference = document.createElement('span'); reference.style.color = 'var(--text-dim)'; document.body.append(reference)
    const dim = getComputedStyle(reference).color; reference.remove()
    return [...document.querySelectorAll('.hidden-entry:not(.selected):not(:focus-visible)')].every(e => getComputedStyle(e).color === dim)
  }), true)
  assert.equal(await c.evaluate(() => !!document.querySelector('.kern-image img')?.naturalWidth || [...document.images].some(img => img.src.includes('fixture.svg') && img.naturalWidth > 0)), true, 'hidden asset must still render')
  assert.deepEqual(discovered().map(f => f.path).sort(), expected(true))
  assert.deepEqual(portablePaths(await mcpInventory(path.join(dir, 'kern-cli.exe'))), portablePaths(cli(['files', 'list'])))
  assert.equal((await search(true, marker)).length, visible.length + hidden.length + 2)
  assert.equal((await search(false, 'windows-hidden')).length, 1)

  // A hidden opened file and its unsaved text remain searchable after turning the preference off.
  await c.click(row('.secret.md')); await c.wait(p => document.querySelector('[role="tab"][aria-selected=true]')?.title === p, path.join(notes, '.secret.md'))
  await c.key('/', 'Slash', 191, 2); await c.wait(() => !!document.querySelector('.source-editor .cm-content'))
  await c.evaluate(() => document.querySelector('.source-editor .cm-content').focus()); await c.key('End', 'End', 35, 2); await c.text('\nprivate-draft-marker')
  await toggle(false)
  assert.equal((await search(true, 'private-draft-marker')).length, 1)
  assert((await search(false, '.secret.md')).includes(path.join(notes, '.secret.md')))
  assert(!fs.readFileSync(path.join(notes, '.secret.md'), 'utf8').includes('private-draft-marker'))
  await c.key('s', 'KeyS', 83, 2); await c.wait(() => !document.querySelector('[role="tab"][aria-selected=true] .dirty-dot'))
  await c.key('w', 'KeyW', 87, 2); await c.wait(() => ![...document.querySelectorAll('[role="tab"]')].some(e => e.title.endsWith('.secret.md')))
  await delay(250) // Let the open-document watch registration finish before querying recent files.
  assert(!(await search(false, '.secret.md')).includes(path.join(notes, '.secret.md')), 'closed hidden recent file leaked')
  assert.equal((await search(true, 'private-draft-marker')).length, 0)

  // Attribute-only changes, regular directory names, and directory deletion must reach both tree and index.
  await c.click(row('build')); await waitRow('build/build.md')
  hide(path.join(notes, 'build'))
  await waitRow('build', false); assert.equal((await search(false, 'build.md')).length, 0)
  hide(path.join(notes, 'build'), false)
  await waitRow('build'); assert.equal((await search(false, 'build.md')).length, 1)
  fs.writeFileSync(path.join(notes, 'build', 'new-external.md'), 'external-visible-marker\n')
  await waitRow('build/new-external.md'); assert.equal((await search(true, 'external-visible-marker')).length, 1)
  fs.renameSync(path.join(notes, 'build', 'new-external.md'), path.join(notes, 'build', 'moved.md'))
  await waitRow('build/moved.md'); await waitRow('build/new-external.md', false)
  fs.unlinkSync(path.join(notes, 'build', 'moved.md')); await waitRow('build/moved.md', false)
  fs.unlinkSync(path.join(notes, 'dist', 'dist.MD')); await waitRow('dist')
  await toggle(true)
  // Restored preference and hidden-root children use identical discovery through the real MCP entry.
  c = await restart(); await waitRow('.folder')
  assert.deepEqual(portablePaths(await mcpInventory(path.join(dir, 'kern-cli.exe'))), portablePaths(cli(['files', 'list'])))
  assert.deepEqual(fs.readFileSync(note), before)
  const screenshotDir = fileURLToPath(new URL('../frontend/test-results/', import.meta.url)); fs.mkdirSync(screenshotDir, { recursive: true })
  await c.screenshot(path.join(screenshotDir, 'hidden03-light.png')); await c.click('[aria-label="切换深色"]'); await c.wait(() => document.documentElement.dataset.theme === 'dark'); await delay(120); await c.screenshot(path.join(screenshotDir, 'hidden03-dark.png'))
  await c.click('[aria-label="Notes 操作"]'); await c.screenshot(path.join(screenshotDir, 'hidden03-menu.png')); await c.key('Escape', 'Escape', 27)
  const online = portablePaths(cli(['files', 'list']))
  c = await restart(async () => {
    assert.equal(cli(['workspace', 'info']).mode, 'offline')
    assert.deepEqual(portablePaths(cli(['files', 'list'])), online)
    assert.deepEqual(portablePaths(await mcpInventory(path.join(dir, 'kern-cli.exe'))), online)
  })
  console.log('PASS hidden discovery desktop: ordinary/empty/asset folders, hidden roots and attributes, single keyboard menu, tree/quick/content parity, draft exception, closed recent filtering, external create/rename/delete, persistence and MCP list')
}, {
  config,
  raw: '# Human\n\nUnchanged\n\n![Local](./.assets/fixture.svg)\n',
  prepare: ({ dir, notes }) => {
    for (const name of ['empty', 'assets', '.assets']) fs.mkdirSync(path.join(notes, name))
    fs.writeFileSync(path.join(notes, '.assets', 'fixture.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="blue"/></svg>')
    fs.writeFileSync(path.join(notes, 'assets', 'image.png'), 'fixture'); fs.writeFileSync(path.join(notes, 'image.png'), 'fixture')
    for (const name of [...visible, ...hidden]) { const p = path.join(notes, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, marker + '\n') }
    hide(path.join(notes, 'private')); hide(path.join(notes, 'hidden-file.md'))
    const mounted = [path.join(dir, '.mounted-root'), path.join(dir, 'HiddenMounted')]
    for (const root of mounted) { fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'root-note.md'), marker + '\n') }
    hide(mounted[1]); config.roots = [notes, ...mounted]
    return { collapsedRoots: [], expandedDirs: [], leftOpen: true, rightOpen: true, window: { width: 1280, height: 820 } }
  },
})
