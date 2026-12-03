import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { desktop } from './test-support/desktop.mjs'

const raw = '---\ntitle: Original\n---\n\n# Menu\n\nAlpha beta gamma\n\nSecond paragraph\n\n```js\nconst original = 1\n```\n\nEnd\n'
const support = fileURLToPath(new URL('./test-support/', import.meta.url))
await desktop(9269, async ({ c: initial, dir, note, data, restart, delay }) => {
  let c = initial
  const select = async (text, selector = '.ProseMirror') => {
    if (selector === '.source-editor .cm-content') {
      // CodeMirror owns its selection state; use real keyboard input instead
      // of racing a DOM Range update against its selection observer.
      const target = await c.evaluate(text => {
        const editor = document.querySelector('.source-editor .cm-content'); editor.focus()
        const lines = [...editor.querySelectorAll('.cm-line')].map(line => line.textContent)
        const line = lines.findIndex(line => line.includes(text))
        if (line < 0) throw Error('Selection text not found: ' + text)
        return { line, column: lines[line].indexOf(text) }
      }, text)
      await c.key('Home', 'Home', 36, 2)
      for (let i = 0; i < target.line; i++) await c.key('ArrowDown', 'ArrowDown', 40)
      await c.key('Home', 'Home', 36)
      for (let i = 0; i < target.column; i++) await c.key('ArrowRight', 'ArrowRight', 39)
      for (const _ of text) await c.key('ArrowRight', 'ArrowRight', 39, 8)
      await c.wait(text => getSelection().toString() === text, text)
      return
    }
    await c.evaluate(({ text, selector }) => {
      const editor = document.querySelector(selector); editor.focus()
      const start = editor.textContent.indexOf(text)
      if (start < 0) throw Error('Selection text not found: ' + text)
      const walk = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT), range = document.createRange()
      let node, offset = 0, anchored = false
      while (node = walk.nextNode()) {
        const end = offset + node.textContent.length
        if (!anchored && start < end) { range.setStart(node, start - offset); anchored = true }
        if (anchored && start + text.length <= end) {
          range.setEnd(node, start + text.length - offset)
          getSelection().removeAllRanges(); getSelection().addRange(range); node.parentElement.scrollIntoView({ block: 'nearest' }); return
        }
        offset = end
      }
      throw Error('Selection boundary not found: ' + text)
    }, { text, selector })
    await delay(80)
  }
  const open = async (keyboard = false) => {
    if (keyboard) await c.key('F10', 'F10', 121, 8)
    else {
      const position = await c.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { x: r.left + 3, y: r.top + r.height / 2 } })
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'right', clickCount: 1, ...position })
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'right', clickCount: 1, ...position })
    }
    await c.wait(() => !!document.querySelector('.editor-context-menu'))
  }
  const item = async text => {
    await c.wait(text => [...document.querySelectorAll('.editor-context-menu button')].some(e => e.textContent.trim().split('Ctrl')[0] === text && !e.disabled), text)
    await c.evaluate(text => [...document.querySelectorAll('.editor-context-menu button')].find(e => e.textContent.trim().split('Ctrl')[0] === text).click(), text)
  }
  const dismissed = () => c.wait(() => !document.querySelector('.editor-context-menu'))
  const save = async () => { await c.key('s', 'KeyS', 83, 2); await c.wait(() => document.querySelector('.statusbar [role=status]')?.textContent === '已保存' && !document.querySelector('[role=tab][aria-selected=true] .dirty-dot')) }
  const undo = async () => { await open(true); await item('撤销'); await dismissed() }
  const screenshot = async name => { const root = fileURLToPath(new URL('../frontend/test-results/', import.meta.url)); fs.mkdirSync(root, { recursive: true }); await c.screenshot(path.join(root, name)) }
  const ready = path.join(dir, 'clipboard.ready'), done = path.join(dir, 'clipboard.done')
  const clipboard = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(support, 'image-clipboard.ps1'), '-ReadyFile', ready, '-DoneFile', done], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), clipboardExit = once(clipboard, 'close')
  let errors = ''; clipboard.stderr.on('data', chunk => errors += chunk)
  try {
    for (let n = 0; n < 100 && !fs.existsSync(ready); n++) await delay(50)
    assert(fs.existsSync(ready), errors)
    await c.wait(() => !!document.querySelector('.ProseMirror p'))
    await select('beta'); await open()
    assert.equal(await c.evaluate(() => [...document.querySelectorAll('.editor-context-menu button')].find(e => e.textContent.startsWith('撤销')).disabled), true)
    assert.equal(await c.evaluate(() => document.querySelector('.editor-context-menu button').getBoundingClientRect().height), 28)
    await screenshot('context05-light.png')
    const hoverGroup = async label => {
      const coords = await c.evaluate(label => {const el = [...document.querySelectorAll('.editor-context-menu [aria-haspopup=menu]')].find(b=>b.textContent === label); const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}},label)
      await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',...coords})
      await c.wait(label => !!document.querySelector(`.editor-context-menu[aria-label="${label}"]`),label)
      assert(await c.evaluate(()=>!!document.querySelector('.editor-context-menu[aria-label="编辑操作"]')))
    }
    await hoverGroup('段落'); await hoverGroup('文本格式'); await item('粗体'); await dismissed()
    await c.wait(() => document.querySelector('.ProseMirror strong')?.textContent === 'beta')
    assert.equal(await c.evaluate(() => getSelection().toString()), 'beta')
    await save(); assert(fs.readFileSync(note, 'utf8').includes('Alpha **beta** gamma'))
    await undo(); await c.wait(() => !document.querySelector('.ProseMirror strong'))
    await open(true); await item('重做'); await dismissed(); await c.wait(() => !!document.querySelector('.ProseMirror strong'))
    console.log('PASS context rich format/undo/redo and selection')

    await select('Second paragraph'); await open(true); await item('段落'); await item('标题 2'); await dismissed()
    await c.wait(() => document.querySelector('.ProseMirror h2')?.textContent === 'Second paragraph')
    await undo(); await select('Second paragraph'); await open(); await item('段落'); await item('无序列表'); await dismissed()
    await c.wait(() => document.querySelector('.ProseMirror ul')?.textContent.includes('Second paragraph'))
    await undo()

    await select('Second paragraph'); await open(true); await item('增加首行缩进'); await dismissed(); await save()
    assert(fs.readFileSync(note,'utf8').includes('　　Second paragraph'))
    await c.key('/','Slash',191,2); await c.wait(()=>!!document.querySelector('.source-editor .cm-content'))
    await c.key('/','Slash',191,2); await c.wait(()=>[...document.querySelectorAll('.ProseMirror p')].some(p=>p.textContent==='　　Second paragraph'))
    await select('Second paragraph'); await open(true); await item('减少首行缩进'); await dismissed(); await save()
    assert(!fs.readFileSync(note,'utf8').includes('　　Second paragraph'))
    // Copy/cut/paste through the OS clipboard, preserving Markdown formatting.
    await select('beta'); await open(true); await item('复制'); await dismissed()
    await delay(150)
    const readClipboard = () => execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', '[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Windows.Forms; [Console]::Write([System.Windows.Forms.Clipboard]::GetText())'], { encoding: 'utf8', windowsHide: true })
    assert.equal(readClipboard(), 'beta')
    const copiedHTML = execFileSync('powershell.exe', ['-NoProfile', '-STA', '-Command', '[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); Add-Type -AssemblyName System.Windows.Forms; [Console]::Write([System.Windows.Forms.Clipboard]::GetData("HTML Format"))'], { encoding: 'utf8', windowsHide: true })
    assert(copiedHTML.includes('<strong>beta</strong>'))
    await select('Second paragraph'); await open(true); await item('粘贴'); await dismissed()
    await c.wait(() => [...document.querySelectorAll('.ProseMirror strong')].length === 2)
    await undo()
    await select('gamma'); await open(true); await item('剪切'); await dismissed(); await c.wait(() => !document.querySelector('.ProseMirror').textContent.includes('gamma'))
    assert.equal(readClipboard(), 'gamma'); await undo()
    // HTML from the real clipboard still passes the editor's normal paste cleanup.
    await c.evaluate(async () => { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob(['Clean clipboard'], { type: 'text/plain' }), 'text/html': new Blob(['<p style="color:red" onclick="window.unsafePaste=true">Clean <strong>clipboard</strong><script>window.unsafePaste=true</script></p>'], { type: 'text/html' }) })]) })
    await select('Second paragraph'); await open(true); await item('粘贴'); await dismissed()
    await c.wait(() => document.querySelector('.ProseMirror').textContent.includes('Clean clipboard'))
    await save(); const cleanPaste = fs.readFileSync(note, 'utf8'); assert(cleanPaste.includes('**clipboard**')); assert(!cleanPaste.includes('onclick')); assert(!cleanPaste.includes('<script')); assert.equal(await c.evaluate(() => !!window.unsafePaste), false)
    await undo()
    console.log('PASS context system clipboard copy/cut/paste and HTML cleanup')

    // A denied clipboard never deletes the selection, and delayed paste cannot replace newer input.
    await select('gamma'); await c.evaluate(() => { window.originalClipboardWrite = navigator.clipboard.write; navigator.clipboard.write = async () => { throw new DOMException('denied', 'NotAllowedError') } })
    try { await open(true); await item('剪切'); await dismissed(); await c.wait(() => document.body.textContent.includes('无法写入剪贴板')); assert(await c.evaluate(() => document.querySelector('.ProseMirror').textContent.includes('gamma'))) }
    finally { await c.evaluate(() => { navigator.clipboard.write = window.originalClipboardWrite; delete window.originalClipboardWrite }) }
    await c.evaluate(() => { window.originalClipboardRead = navigator.clipboard.read; navigator.clipboard.read = () => new Promise(resolve => { window.finishClipboardRead = () => resolve([new ClipboardItem({ 'text/plain': new Blob(['late overwrite'], { type: 'text/plain' }) })]) }) })
    try {
      await select('gamma'); await open(true); await item('粘贴'); await dismissed(); await c.wait(() => !!window.finishClipboardRead)
      await select('End'); await c.text('New end'); await c.evaluate(() => window.finishClipboardRead())
      await c.wait(() => document.body.textContent.includes('编辑位置已改变'))
      assert(await c.evaluate(() => document.querySelector('.ProseMirror').textContent.includes('New end'))); assert.equal(await c.evaluate(() => document.querySelector('.ProseMirror').textContent.includes('late overwrite')), false)
    } finally { await c.evaluate(() => { navigator.clipboard.read = window.originalClipboardRead; delete window.originalClipboardRead; delete window.finishClipboardRead }) }
    await undo()
    // A right click outside the original selection targets the clicked paragraph.
    await select('beta')
    const outsidePoint = await c.evaluate(() => { const p = [...document.querySelectorAll('.ProseMirror > p')].find(e => e.textContent === 'Second paragraph'), r = p.getBoundingClientRect(); return { x: r.left + 4, y: r.top + 10 } })
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, button: 'right', clickCount: 1, ...outsidePoint })
    await c.wait(() => !!document.querySelector('.editor-context-menu')); await item('段落'); await item('引用'); await dismissed()
    await c.wait(() => document.querySelector('.ProseMirror blockquote')?.textContent.includes('Second paragraph'))
    assert.equal(await c.evaluate(() => document.querySelector('.ProseMirror strong')?.textContent), 'beta'); await undo()
    console.log('PASS context clipboard failure/delayed response and clicked paragraph targeting')

    // Embedded code and properties retain raw text and the outer document history.
    for (const [selector, text] of [['.milkdown-code-block .cm-content', 'const original = 1'], ['.properties-editor .cm-content', 'title: Original']]) {
      if (selector.includes('properties')) await c.click('.properties-toggle')
      await c.wait(selector => !!document.querySelector(selector), selector)
      await select(text, selector); await open()
      assert.equal(await c.evaluate(() => document.querySelector('.editor-context-menu').textContent.includes('文本格式')), false)
      await item('剪切'); await dismissed(); await c.wait(({ selector, text }) => !document.querySelector(selector)?.textContent.includes(text), { selector, text })
      assert.equal(readClipboard(), text)
      await open(true); await item('粘贴'); await dismissed(); await c.wait(({ selector, text }) => document.querySelector(selector)?.textContent.includes(text), { selector, text })
      await undo(); await c.wait(({ selector, text }) => !document.querySelector(selector)?.textContent.includes(text), { selector, text })
      await undo(); await c.wait(({ selector, text }) => document.querySelector(selector)?.textContent.includes(text), { selector, text })
      assert.equal(await c.evaluate(selector => document.querySelector(selector).contains(document.activeElement), selector), true)
    }
    await save(); assert(fs.readFileSync(note, 'utf8').startsWith('---\ntitle: Original\n---\n\n'))
    console.log('PASS context code/properties raw cut and shared undo')

    // IME composition cannot be displaced by the menu shortcut.
    await c.evaluate(() => document.querySelector('.properties-editor .cm-content').focus()); await c.key('End', 'End', 35, 2)
    await c.send('Input.imeSetComposition', { text: '中文', selectionStart: 2, selectionEnd: 2 }); await c.key('F10', 'F10', 121, 8)
    assert.equal(await c.evaluate(() => !!document.querySelector('.editor-context-menu')), false)
    await c.text('中文'); await c.key('z', 'KeyZ', 90, 2); await save()
    // Switch source and apply plain text clipboard edits through the same menu.
    await c.key('/', 'Slash', 191, 2); await c.wait(() => !!document.querySelector('.source-editor .cm-content'))
    await select('gamma', '.source-editor .cm-content'); await open(true)
    assert.equal(await c.evaluate(() => document.querySelector('.editor-context-menu').textContent.includes('文本格式')), false)
    await item('剪切'); await dismissed(); await c.wait(() => !document.querySelector('.source-editor .cm-content')?.textContent.includes('gamma'))
    await undo(); await c.wait(() => document.querySelector('.source-editor .cm-content')?.textContent.includes('gamma'))
    await open(true); await c.key('End', 'End', 35); assert.equal(await c.evaluate(() => document.activeElement?.textContent), '插入')
    await item('全选'); await dismissed(); assert.equal(await c.evaluate(() => getSelection().toString()), fs.readFileSync(note, 'utf8'))
    await open(true); await c.key('Escape', 'Escape', 27); await dismissed(); await c.wait(() => !!document.activeElement?.closest('.source-editor'))
    await c.click('[aria-label="切换深色"]'); await open(true); await screenshot('context05-source-dark.png'); await c.key('Escape', 'Escape', 27); await dismissed()
    await save(); const saved = fs.readFileSync(note)
    c = await restart(() => {
      const p = path.join(data, 'session.json'), session = JSON.parse(fs.readFileSync(p, 'utf8'))
      fs.writeFileSync(p, JSON.stringify({ ...session, leftOpen: false, rightOpen: false, window: { ...session.window, width: 800, height: 768, maximized: false } }))
    })
    await c.wait(() => !!document.querySelector('.ProseMirror')); assert.deepEqual(fs.readFileSync(note), saved)
    await select('gamma'); await open()
    const bounds = await c.evaluate(() => { const r = document.querySelector('.editor-context-menu').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: innerWidth, height: innerHeight } })
    assert.equal(bounds.width, 800); assert(bounds.left >= 6 && bounds.top >= 6 && bounds.right <= bounds.width - 6 && bounds.bottom <= bounds.height - 6)
    await screenshot('context05-narrow.png'); await c.key('Escape', 'Escape', 27); await dismissed()
    console.log('PASS editor context: real pointer/keyboard menu, rich format/paragraph/list, system copy/cut/paste, code/properties/source, shared undo, IME, focus, 28px themes/narrow and saved restart')
  } finally { fs.writeFileSync(done, 'done'); const [code] = await clipboardExit; assert.equal(code, 0, errors) }
}, { raw, session: { collapsedRoots: [], window: { width: 1280, height: 820 } } })
