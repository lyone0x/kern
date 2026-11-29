import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { desktop } from './test-support/desktop.mjs'

const support = fileURLToPath(new URL('./test-support/', import.meta.url))
const svg = (width, color = 'blue') => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="40"><rect width="${width}" height="40" fill="${color}"/></svg>`
const longReference = './assets/' + ['中文 空格' + 'long-'.repeat(4), 'folder-'.repeat(4)].join('/') + '/长 图片.svg'
const raw = `# 图片\n\n![旧图片](<./assets/旧 图片.svg>)\n\n![长路径](<${longReference}>)\n\n![缺失](./missing.png)\n\n![拒绝](../outside.svg)\n\n![网络](http://127.0.0.1:1/unavailable.png)\n\nEnd\n`

await desktop(9268, async ({ c: initial, dir, notes, data, note, back, proc, restart, delay }) => {
  let c = initial
  const mode = async source => {
    if (await c.evaluate(source => !!document.querySelector(source ? '.source-editor' : '.ProseMirror'), source)) return
    await c.key('/', 'Slash', 191, 2); await c.wait(source => !!document.querySelector(source ? '.source-editor .cm-content' : '.ProseMirror'), source)
  }
  const save = async () => { await c.key('s', 'KeyS', 83, 2); await c.wait(() => !document.querySelector('[role="tab"][aria-selected=true] .dirty-dot') && document.querySelector('.statusbar [role="status"]')?.textContent === '已保存') }
  const clickImage = async src => {
    await c.evaluate(src => document.querySelector(`.kern-image[data-source="${CSS.escape(src)}"]`).scrollIntoView({ block: 'center' }), src)
    const position = await c.evaluate(src => { const r = document.querySelector(`.kern-image[data-source="${CSS.escape(src)}"]`).getBoundingClientRect(); return { x: r.x + Math.min(10, r.width / 2), y: r.y + Math.min(10, r.height / 2) } }, src)
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position })
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position })
    await c.wait(() => !!document.querySelector('.image-path-row input') && !document.querySelector('[aria-label="复制图片路径"]').disabled)
  }
  const closePath = async () => { await c.key('Escape', 'Escape', 27); await c.wait(() => !document.querySelector('.image-path-popover')) }
  const value = () => c.evaluate(() => document.querySelector('.image-path-row input')?.value)
  const pointerClick = async selector => {
    const position = await c.evaluate(selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, selector)
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position })
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position })
  }
  const end = async () => {
    await c.evaluate(() => { const e = document.querySelector('.source-editor .cm-content,.ProseMirror'); e.focus(); if (e.classList.contains('ProseMirror')) { const r = document.createRange(); r.selectNodeContents(e); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r) } })
    if (await c.evaluate(() => !!document.querySelector('.source-editor'))) await c.key('End', 'End', 35, 2)
  }
  const inject = (width, kind = 'paste') => c.evaluate(({ width, kind }) => {
    const e = document.querySelector('.source-editor .cm-content,.ProseMirror'), data = new DataTransfer()
    data.items.add(new File([kind === 'invalid' ? 'invalid image bytes' : `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="40"><rect width="${width}" height="40" fill="blue"/></svg>`], '输入.svg', { type: 'image/svg+xml' }))
    if (kind === 'drop') { const r = e.getBoundingClientRect(); e.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data, clientX: r.left + 40, clientY: r.top + 30 })) }
    else e.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, { width, kind })
  const tab = async name => { await c.evaluate(name => [...document.querySelectorAll('[role="tab"]')].find(e => e.title === name).click(), name); await c.wait(() => !!document.querySelector('.cm-content,.ProseMirror')) }
  await c.wait(() => document.querySelector('.kern-image img')?.naturalWidth === 100)
  const ready = path.join(dir, 'clipboard.ready'), done = path.join(dir, 'clipboard.done')
  const clipboard = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(support, 'image-clipboard.ps1'), '-ReadyFile', ready, '-DoneFile', done], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), clipboardExit = once(clipboard, 'close')
  let clipboardError = ''; clipboard.stderr.on('data', chunk => { clipboardError += chunk })
  try {
    for (let n = 0; n < 100 && !fs.existsSync(ready); n++) await delay(50)
    assert(fs.existsSync(ready), clipboardError)
    await clickImage('./assets/旧 图片.svg')
    assert.equal(await value(), path.join(notes, 'assets', '旧 图片.svg'))
    const layout = await c.evaluate(() => ({ top: document.querySelector('.image-path-popover').getBoundingClientRect().top, bottom: document.querySelector('.image-path-popover').getBoundingClientRect().bottom, image: document.querySelector('.kern-image').getBoundingClientRect().top, row: document.querySelector('.image-path-row').getBoundingClientRect().height, dirty: !!document.querySelector('.dirty-dot'), scroll: document.querySelector('.rich-scroller').scrollTop }))
    assert.equal(layout.row, 28); assert.equal(layout.dirty, false); assert(layout.bottom <= layout.image)
    await c.click('[aria-label="复制图片路径"]'); await c.wait(() => document.querySelector('.image-path-status')?.textContent === '已复制')
    const copied = execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Windows.Forms; [Console]::Write([System.Windows.Forms.Clipboard]::GetText())'], { windowsHide: true, encoding: 'utf8' })
    assert.equal(copied, path.join(notes, 'assets', '旧 图片.svg'))
    await closePath(); assert.equal(await c.evaluate(() => document.querySelector('.rich-scroller').scrollTop), layout.scroll)
    assert.equal(fs.readFileSync(note, 'utf8'), raw)

    const screenshots = fileURLToPath(new URL('../frontend/test-results/', import.meta.url)); fs.mkdirSync(screenshots, { recursive: true })
    await clickImage(longReference); assert.equal(await value(), path.join(notes, longReference)); assert.equal(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await c.screenshot(path.join(screenshots, 'images04-path-light.png'))
    await pointerClick('[aria-label="切换深色"]'); await c.wait(() => document.documentElement.dataset.theme === 'dark'); await c.wait(() => !document.querySelector('.image-path-popover')); await clickImage(longReference)
    await c.screenshot(path.join(screenshots, 'images04-path-dark.png')); await closePath()
    for (const [ref, status] of [['./missing.png', '图片不存在'], ['../outside.svg', '无法访问图片'], ['http://127.0.0.1:1/unavailable.png', '图片未加载']]) {
      await clickImage(ref); assert.equal(await value(), ref); assert.equal(await c.evaluate(() => document.querySelector('.image-path-status')?.textContent), status); await closePath()
    }
    // Repeat rapid pointer -> keyboard surfaces without waiting for the older
    // close timer. A stale Radix cleanup must not steal the newest origin.
    for (let round = 0; round < 20; round++) {
      await clickImage(longReference); await closePath()
      await c.evaluate(() => document.querySelector('.kern-image').focus()); await c.key('Enter', 'Enter', 13); await c.wait(() => !!document.querySelector('.image-path-popover')); await closePath()
      await c.wait(() => document.activeElement === document.querySelector('.kern-image'))
      await c.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))))
      assert.equal(await c.evaluate(() => document.activeElement === document.querySelector('.kern-image')), true, `Image focus must stay restored after deferred cleanup (round ${round})`)
    }
    assert.equal(await c.evaluate(() => !!document.querySelector('.dirty-dot')), false)
    assert.equal(fs.readFileSync(note, 'utf8'), raw)
    // A path popup can switch anchors with one click; its old focus must not close the replacement.
    await clickImage('./assets/旧 图片.svg'); await clickImage(longReference)
    assert.equal(await value(), path.join(notes, longReference)); await closePath()
    // Keep status accurate when an already displayed image disappears and comes back.
    await clickImage('./assets/旧 图片.svg')
    const originalImage = path.join(notes, 'assets', '旧 图片.svg')
    fs.unlinkSync(originalImage)
    await c.wait(() => document.querySelector('.image-path-status')?.textContent === '图片不存在')
    assert.equal(await value(), './assets/旧 图片.svg')
    fs.writeFileSync(originalImage, svg(100))
    await c.wait(() => !document.querySelector('.image-path-status') && document.querySelector('.image-path-row input')?.value.endsWith('旧 图片.svg'))
    assert.equal(await value(), originalImage); await closePath()

    // Real Windows bitmap clipboard, then real editor drop in the other mode.
    fs.writeFileSync(path.join(dir, 'clipboard.reset'), 'reset')
    for (let n = 0; n < 100 && !fs.existsSync(path.join(dir, 'clipboard.reset.done')); n++) await delay(50)
    assert(fs.existsSync(path.join(dir, 'clipboard.reset.done')), 'native clipboard was not reset')
    await end(); await c.send('Page.bringToFront')
    await c.evaluate(() => { window.__nativePaste = null; document.addEventListener('paste', e => { window.__nativePaste = { trusted: e.isTrusted, files: e.clipboardData.files.length } }, { capture: true, once: true }) })
    await c.key('v', 'KeyV', 86, 2)
    await c.wait(() => [...document.querySelectorAll('.kern-image img')].some(img => img.naturalWidth === 160))
    assert.deepEqual(await c.evaluate(() => window.__nativePaste), { trusted: true, files: 1 })
    await save()
    let content = fs.readFileSync(note, 'utf8'); assert(content.includes('./.assets/')); assert(content.includes('./assets/旧 图片.svg'))
    await mode(true); await end(); await inject(120, 'drop'); await c.wait(() => document.querySelector('.source-editor .cm-content')?.textContent.includes('./.assets/'))
    await delay(150); await save(); content = fs.readFileSync(note, 'utf8')
    assert.equal(fs.readdirSync(path.join(notes, '.assets')).length, 2); assert(!content.includes('kern-import-')); assert(!content.includes('data:image/'))
    await c.key('z', 'KeyZ', 90, 2); await c.key('y', 'KeyY', 89, 2); await save(); assert(!fs.readFileSync(note, 'utf8').includes('kern-import-'))
    await mode(false); await c.wait(() => [...document.querySelectorAll('.kern-image img')].some(img => img.naturalWidth === 120)); await clickImage('./assets/旧 图片.svg'); await closePath()

    // Backend validation failure removes its placeholder and preserves the document.
    const beforeFailure = fs.readFileSync(note, 'utf8'), imagesBefore = fs.readdirSync(path.join(notes, '.assets'))
    await end(); await inject(0, 'invalid'); await c.wait(() => [...document.querySelectorAll('.editor-banner')].some(e => e.textContent.includes('图片内容与扩展名不符')))
    await save(); assert.equal(fs.readFileSync(note, 'utf8'), beforeFailure); assert.deepEqual(fs.readdirSync(path.join(notes, '.assets')), imagesBefore)
    // Switching away during upload must retain the intended draft.
    await end(); await inject(130); await tab(back)
    await c.wait(() => !document.querySelector('[aria-label="正在保存图片"]'))
    await tab(note); await c.wait(() => [...document.querySelectorAll('.kern-image img')].some(img => img.naturalWidth === 130)); await save()
    assert.equal(fs.readFileSync(back, 'utf8'), '# Other\nbackground\n')

    await c.key('n', 'KeyN', 78, 2); await c.wait(() => document.querySelector('[role="tab"][aria-selected=true]')?.textContent.includes('未命名'))
    await c.wait(() => !!document.querySelector('.ProseMirror')); await end(); await inject(140)
    await delay(300); execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(support, 'file-dialog.ps1'), '-TargetProcessId', String(proc.pid), '-Cancel'], { windowsHide: true })
    await c.wait(() => document.querySelector('.statusbar [role="status"]')?.textContent === '未保存')
    assert.equal(await c.evaluate(() => !!document.querySelector('.kern-image')), false); assert.equal(await c.evaluate(() => !!document.querySelector('.editor-banner.error')), false)
    await end(); await inject(140); await delay(300)
    const first = path.join(dir, 'first-image.md')
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(support, 'file-dialog.ps1'), '-TargetProcessId', String(proc.pid), '-FilePath', first], { windowsHide: true })
    await c.wait(() => document.querySelector('.kern-image img')?.naturalWidth === 140); await save()
    assert(fs.readFileSync(first, 'utf8').includes('./.assets/')); assert.equal(fs.readdirSync(path.join(dir, '.assets')).length, 1)
    await tab(note); await save(); const saved = fs.readFileSync(note)
    try { c = await restart(() => {
      const sessionPath = path.join(data, 'session.json'), session = JSON.parse(fs.readFileSync(sessionPath, 'utf8'))
      fs.writeFileSync(sessionPath, JSON.stringify({ ...session, leftOpen: false, rightOpen: false, window: { ...session.window, width: 800, height: 768, maximized: false } }))
    }) }
    catch (error) { console.error('Restart state:', await c.evaluate(() => ({ dialogs: [...document.querySelectorAll('[role="dialog"]')].map(e => e.textContent), dirty: [...document.querySelectorAll('.tab')].map(e => ({ text: e.textContent, dirty: !!e.querySelector('.dirty-dot') })), status: document.querySelector('.statusbar').textContent, banners: [...document.querySelectorAll('.editor-banner')].map(e => e.textContent) }))); throw error }
    await c.wait(() => [...document.querySelectorAll('.kern-image img')].some(img => img.naturalWidth === 160)); assert.deepEqual(fs.readFileSync(note), saved)
    await clickImage(longReference)
    const bounds = await c.evaluate(() => { const r = document.querySelector('.image-path-popover').getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth } })
    assert.equal(bounds.width, 800); assert(bounds.left >= 6 && bounds.right <= bounds.width - 6); assert.equal(bounds.overflow, false)
    await c.screenshot(path.join(screenshots, 'images04-restarted-narrow.png')); await closePath()
    assert.equal(fs.readFileSync(path.join(notes, 'assets', '旧 图片.svg'), 'utf8'), svg(100))
    console.log('PASS image workflow: legacy paths unchanged, authorized absolute paths, missing/denied/network references, keyboard/copy/Esc, native clipboard PNG, source drop, undo/redo, tab ownership, first-save cancel/retry and restart')
  } finally {
    fs.writeFileSync(done, 'done'); const [code] = await clipboardExit; assert.equal(code, 0, clipboardError)
  }
}, {
  raw,
  prepare: ({ dir, notes }) => {
    for (const ref of ['./assets/旧 图片.svg', longReference]) { const p = path.join(notes, ref); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, svg(100)) }
    fs.writeFileSync(path.join(dir, 'outside.svg'), svg(100))
    return { collapsedRoots: [], window: { width: 1280, height: 820 } }
  },
})
