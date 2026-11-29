import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { desktop } from './test-support/desktop.mjs'

const support = fileURLToPath(new URL('./test-support/', import.meta.url))
const raw = '# Insert\n\nOriginal body\n'
await desktop(9270, async ({ c: initial, dir, notes, note, back, data, proc, restart, delay }) => {
  let c = initial
  const item = async label => {
    await c.wait(label => [...document.querySelectorAll('.editor-context-menu button')].some(e => e.textContent.split('Ctrl')[0].trim() === label && !e.disabled), label)
    const point = await c.evaluate(async label => {
      const b = [...document.querySelectorAll('.editor-context-menu button')].find(e => e.textContent.split('Ctrl')[0].trim() === label && !e.disabled); b.scrollIntoView({ block: 'nearest' })
      let previous = '', stable = 0
      for (let n = 0; n < 30; n++) {
        await new Promise(requestAnimationFrame)
        const r = b.getBoundingClientRect(), next = [r.x, r.y, r.width, r.height].join(',')
        stable = previous === next ? stable + 1 : 0; previous = next
        if (stable >= 2 && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      }
      throw Error('Menu did not settle: ' + label)
    }, label)
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point })
  }
  const ready = () => c.wait(() => !!document.querySelector('.ProseMirror,.source-editor .cm-content'))
  const mode = async source => { if (await c.evaluate(source => !!document.querySelector(source ? '.source-editor' : '.ProseMirror'), source)) return; await c.key('/', 'Slash', 191, 2); await c.wait(source => !!document.querySelector(source ? '.source-editor .cm-content' : '.ProseMirror'), source) }
  const end = async () => {
    await c.evaluate(() => {
      const e = document.querySelector('.source-editor .cm-content,.ProseMirror'); e.focus()
      if (e.classList.contains('ProseMirror')) { const range = document.createRange(); range.selectNodeContents(e.lastElementChild); range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range) }
    }); if (await c.evaluate(() => !!document.querySelector('.source-editor'))) await c.key('End', 'End', 35, 2)
    await delay(80)
  }
  const menu = async () => { await c.key('F10', 'F10', 121, 8); await c.wait(() => !!document.querySelector('.editor-context-menu')); await item('插入') }
  const insert = async name => { await menu(); await item(name); if (name !== '链接…') await c.wait(() => !document.querySelector('.editor-context-menu')); else await c.wait(() => document.activeElement?.getAttribute('aria-label') === '链接地址') }
  const save = async () => { await c.key('s', 'KeyS', 83, 2); await c.wait(() => document.querySelector('.statusbar [role=status]')?.textContent === '已保存' && !document.querySelector('[role=tab][aria-selected=true] .dirty-dot')) }
  const undo = async () => { await c.key('z', 'KeyZ', 90, 2); await delay(80) }
  const tab = async p => { await c.evaluate(p => [...document.querySelectorAll('[role=tab]')].find(e => e.title === p).click(), p); await ready() }
  const chooseFile = async (p, cancel = false) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(support, 'file-dialog.ps1'), '-TargetProcessId', String(proc.pid), '-IncludeChildProcesses', ...(cancel ? ['-Cancel'] : ['-FilePath', p])], { windowsHide: true })
  const screenshot = async name => { const root = fileURLToPath(new URL('../frontend/test-results/', import.meta.url)); fs.mkdirSync(root, { recursive: true }); await c.screenshot(path.join(root, name)) }
  await ready()
  await end(); await insert('文档属性'); await c.wait(() => !!document.activeElement?.closest('.properties-editor'))
  assert.equal(await c.evaluate(() => document.querySelectorAll('.document-properties').length), 1)
  await c.text('title: "新属性"'); await save()
  assert.equal(fs.readFileSync(note, 'utf8'), '---\ntitle: "新属性"\n---\n\n' + raw)
  await end(); await insert('文档属性'); assert.equal(await c.evaluate(() => document.querySelectorAll('.document-properties').length), 1)
  await end(); await insert('后方段落'); await c.text('Link point'); await save()
  // Link UI accepts a Unicode/space destination, serialization preserves its value.
  await end(); await insert('链接…')
  await c.evaluate(() => { document.querySelector('[aria-label="链接文字"]').focus() }); await c.text('中文 [label]')
  await c.evaluate(() => document.querySelector('[aria-label="链接地址"]').focus()); await c.text('javascript:alert(1)'); await item('插入')
  await c.wait(() => document.querySelector('.editor-link-error')?.textContent.includes('仅支持'))
  assert.equal(await c.evaluate(() => document.activeElement?.closest('.editor-link-form') !== null), true)
  await c.evaluate(() => document.querySelector('[aria-label="链接地址"]').focus()); await c.key('a', 'KeyA', 65, 2); await c.text('./文件 夹/页(一).md?x=1&y=2')
  await screenshot('insert06-link-light.png'); await item('插入'); await c.wait(() => !document.querySelector('.editor-link-form'))
  await c.wait(() => [...document.querySelectorAll('.ProseMirror a')].some(a => a.getAttribute('href') === './文件 夹/页(一).md?x=1&y=2'))
  await save(); assert(fs.readFileSync(note, 'utf8').includes('文件 夹'))

  await end(); await insert('后方段落'); await insert('表格'); await c.wait(() => !!document.querySelector('.kern-table'))
  await c.text('Cell'); await c.wait(() => document.querySelector('.kern-table')?.textContent.includes('Cell')); await save()
  assert(fs.readFileSync(note, 'utf8').includes('| Cell'))
  await end(); await insert('后方段落'); await insert('代码块'); await c.wait(() => !!document.activeElement?.closest('.milkdown-code-block'))
  await c.text('const inserted = 1'); await save(); assert(fs.readFileSync(note, 'utf8').includes('const inserted = 1'))
  // Return to a body paragraph without applying body commands inside the code block.
  await c.key('Enter', 'Enter', 13, 2); await delay(80)
  await insert('公式块'); await c.wait(() => document.activeElement?.getAttribute('aria-label') === '公式原文'); await c.text('E = mc^2'); await c.key('Escape', 'Escape', 27); await save()
  assert(fs.readFileSync(note, 'utf8').includes('E = mc^2'))
  await end(); await insert('后方段落'); await insert('行内公式'); await c.wait(() => document.activeElement?.getAttribute('aria-label') === '公式原文'); await c.text('a+b'); await c.key('Escape', 'Escape', 27); await save()
  assert(fs.readFileSync(note, 'utf8').includes('$a+b$'))
  await end(); await insert('分隔线'); await c.wait(() => !!document.querySelector('.ProseMirror hr')); await undo(); await c.wait(() => !document.querySelector('.ProseMirror hr'))
  await insert('分隔线'); await save()
  console.log('PASS preview insert properties/link/table/code/math/hr and editing focus')

  // Use the native file picker, including cancel, failure and first-save cancellation.
  await end(); await insert('后方段落'); await save(); const beforeCancel = fs.readFileSync(note)
  await insert('图片…'); await chooseFile('', true); await delay(120); await save(); assert.deepEqual(fs.readFileSync(note), beforeCancel)
  await end(); await insert('图片…'); await chooseFile(path.join(dir, 'invalid.svg'))
  await c.wait(() => document.querySelector('.editor-banner')?.textContent.includes('图片内容与扩展名不符')); assert.deepEqual(fs.readFileSync(note), beforeCancel)
  await end(); await insert('图片…'); await chooseFile(path.join(dir, '中文 图片.svg'))
  await c.wait(() => document.querySelector('.kern-image img')?.naturalWidth === 150); await save()
  assert.equal(fs.readdirSync(path.join(notes, '.assets')).length, 1); assert(fs.readFileSync(note, 'utf8').includes('./.assets/'))
  await undo(); await c.wait(() => !document.querySelector('.kern-image')); await c.key('y', 'KeyY', 89, 2); await c.wait(() => document.querySelector('.kern-image img')?.naturalWidth === 150); await save()
  assert(!fs.readFileSync(note, 'utf8').includes('kern-import-'))
  // Switching after file selection keeps the upload attached to this document.
  await c.evaluate(() => { window.originalFetch = window.fetch; window.fetch = async (...args) => { if (String(args[0]).includes('__kern_asset__') && args[1]?.method === 'POST') { window.uploadHeld = true; await new Promise(resolve => { window.finishUpload = resolve }) }; return window.originalFetch(...args) } })
  await end(); await insert('图片…'); await chooseFile(path.join(dir, '中文 图片.svg')); await c.wait(() => window.uploadHeld)
  await tab(back); await c.evaluate(() => { window.fetch = window.originalFetch; window.finishUpload() }); await tab(note)
  await c.wait(() => document.querySelectorAll('.kern-image img').length === 2 && [...document.querySelectorAll('.kern-image img')].every(img => img.naturalWidth === 150)); await save()
  assert(!fs.readFileSync(back, 'utf8').includes('.assets'))
  await c.key('n', 'KeyN', 78, 2); await c.wait(() => document.querySelector('[role=tab][aria-selected=true]')?.textContent.includes('未命名')); await ready()
  await end(); await insert('图片…'); await chooseFile(path.join(dir, '中文 图片.svg')); await chooseFile('', true)
  await c.wait(() => document.querySelector('.statusbar [role=status]')?.textContent === '未保存'); assert.equal(await c.evaluate(() => !!document.querySelector('.kern-image')), false)
  await c.key('w', 'KeyW', 87, 2); await tab(note)
  const richSaved = fs.readFileSync(note)
  await mode(true); await mode(false); await save(); assert.deepEqual(fs.readFileSync(note), richSaved)
  console.log('PASS native image picker/cancel/invalid file and untitled save cancel')

  // Existing TOML reveals without duplicate properties or rewriting the source.
  await tab(back); await end(); await insert('文档属性'); await c.wait(() => !!document.activeElement?.closest('.properties-editor'))
  assert.equal(await c.evaluate(() => document.querySelector('.properties-toggle').textContent.includes('TOML')), true)
  assert.equal(await c.evaluate(() => !!document.querySelector('[role=tab][aria-selected=true] .dirty-dot')), false)
  await mode(true); await end(); await insert('代码块'); await c.text('source_code'); await save()
  let saved = fs.readFileSync(back, 'utf8'); assert(saved.includes('```\nsource_code\n```'))
  await c.key('End', 'End', 35, 2); await c.text('\n'); await insert('表格'); await c.text('Source cell'); await save()
  saved = fs.readFileSync(back, 'utf8'); assert(saved.includes('Source cell'))
  await mode(false); await c.wait(() => document.querySelector('.milkdown-code-block')?.textContent.includes('source_code')); assert(await c.evaluate(() => !!document.querySelector('.kern-table')))
  await tab(note); await c.click('[aria-label="切换深色"]'); await end(); await menu(); await screenshot('insert06-menu-dark.png'); await c.key('Escape', 'Escape', 27)
  await save(); const final = fs.readFileSync(note); c = await restart(() => {
    const p = path.join(data, 'session.json'), session = JSON.parse(fs.readFileSync(p, 'utf8'))
    fs.writeFileSync(p, JSON.stringify({ ...session, leftOpen: false, rightOpen: false, window: { ...session.window, width: 800, height: 768, maximized: false } }))
  }); await ready()
  assert.deepEqual(fs.readFileSync(note), final); await c.wait(() => document.querySelector('.kern-image img')?.naturalWidth === 150)
  await end(); await insert('链接…'); await c.text('https://example.com/中文 路径')
  const bounds = await c.evaluate(() => { const r = document.querySelector('.editor-link-form').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, width: innerWidth, height: innerHeight } })
  assert.equal(bounds.width, 800); assert(bounds.left >= 6 && bounds.right <= bounds.width - 6 && bounds.bottom <= bounds.height - 6)
  await screenshot('insert06-link-narrow-dark.png'); await c.key('Escape', 'Escape', 27); await c.wait(() => !document.querySelector('.editor-context-menu'))
  assert.equal(await c.evaluate(() => !!document.querySelector('.dirty-dot')), false)
  console.log('PASS insert source transactions, existing TOML, mode roundtrip, narrow link cancellation and saved restart')
}, { raw, prepare({ dir, back }) { fs.writeFileSync(back, '+++\n# retain\ntitle = "Existing"\n+++\n\n# Other\n\nBody\n'); fs.writeFileSync(path.join(dir, 'invalid.svg'), 'not an image'); fs.writeFileSync(path.join(dir, '中文 图片.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="50"><rect width="150" height="50" fill="blue"/></svg>') }, session: { collapsedRoots: [], window: { width: 1280, height: 820 } } })
