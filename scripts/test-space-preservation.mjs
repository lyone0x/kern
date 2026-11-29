import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktop } from './test-support/desktop.mjs'

await desktop(9266, async ({ c, cli, note, back, raw, button, delay }) => {
  const entry = '[aria-label="空间总览 (Ctrl+Shift+A)"]'
  const pointer = async selector => {
    const point = await c.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, selector)
    for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point })
  }
  const closed = () => c.wait(() => !document.querySelector('#space-overview'))
  const visit = async () => {
    await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
    await pointer('[data-space-card="agent"]'); await c.wait(() => !!document.querySelector('[aria-label="Agent 查看区"]'))
    await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
    await pointer('[data-space-card="editor"]'); await closed(); await delay(100)
  }
  const selection = () => c.evaluate(() => ({
    anchor: getSelection().anchorOffset, focus: getSelection().focusOffset, text: getSelection().toString(),
    focused: document.activeElement.className, scroll: document.querySelector('.rich-scroller').scrollTop,
  }))
  await c.wait(() => !!document.querySelector('.ProseMirror p'))
  await c.evaluate(() => {
    const editor = document.querySelector('.ProseMirror'), p = [...editor.querySelectorAll('p')].find(p => p.textContent.startsWith('Selection marker'))
    editor.focus(); p.scrollIntoView({ block: 'center' }); getSelection().setBaseAndExtent(p.firstChild, 16, p.firstChild, 3)
    window.richBeforeSpace = editor
  })
  await delay(100)
  const before = await selection(); assert(before.scroll > 0); assert(before.anchor > before.focus)
  await visit()
  assert.deepEqual(await selection(), before, 'preview backwards selection must remain directional')
  assert.equal(await c.evaluate(() => window.richBeforeSpace === document.querySelector('.ProseMirror')), true)
  assert.equal(fs.readFileSync(note, 'utf8'), raw)
  console.log('PASS preview backwards selection, focus, scroll and instance')

  // Embedded CodeMirror and the parent document retain a single edit history.
  await c.evaluate(() => {
    const cm = document.querySelector('.ProseMirror .cm-content'); cm.scrollIntoView({ block: 'center' }); cm.focus()
  })
  await c.key('End', 'End', 35, 2); await c.text('EMBEDDED_DRAFT'); await c.key('Home', 'Home', 36, 8); await delay(100)
  const embedded = await selection()
  await visit(); assert.deepEqual(await selection(), embedded)
  assert.equal(fs.readFileSync(note, 'utf8'), raw)
  await c.key('z', 'KeyZ', 90, 2); await c.wait(() => !document.querySelector('.ProseMirror .cm-content').textContent.includes('EMBEDDED_DRAFT'))
  console.log('PASS embedded editor selection and shared undo after space navigation')

  // Opening an existing file explicitly while overview is open returns to editing.
  await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
  cli(['doc', 'open', '--path', back, '--space', 'human']); await closed()
  await c.wait(p => document.querySelector('[role="tab"][aria-selected="true"]')?.title === p, back)
  await c.click('[aria-label="关闭 background.md"]'); await c.wait(p => document.querySelector('[role="tab"][aria-selected="true"]')?.title === p, note)

  // Esc must dismiss the close decision, not the navigation behind it.
  await c.wait(() => !!document.querySelector('.ProseMirror'))
  await c.evaluate(() => document.querySelector('.ProseMirror').focus()); await c.key('End', 'End', 35, 2); await c.text('KEEP_ON_CANCEL')
  await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
  await pointer('button.window-close'); await c.wait(() => !!document.querySelector('[role="dialog"]'))
  await c.key('Escape', 'Escape', 27); await c.wait(() => !document.querySelector('[role="dialog"]'))
  assert.equal(await c.evaluate(() => !!document.querySelector('#space-overview')), true, 'close cancellation keeps overview')
  await c.key('Escape', 'Escape', 27); await closed()
  assert.equal(fs.readFileSync(note, 'utf8'), raw)
  await c.click('[aria-label="关闭 human.md"]'); await c.wait(() => !!document.querySelector('[role="dialog"]')); await button('不保存', '[role="dialog"]')
  await c.wait(() => !!document.querySelector('.empty-editor'))
  await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
  assert((await c.evaluate(() => document.querySelector('[data-space-card="editor"]').textContent)).includes('尚无文档'))
  await c.key('Escape', 'Escape', 27); await closed()
  console.log('PASS explicit human open, close cancellation, empty editor and no implicit disk write')
}, { raw: '# Preview space\n\n' + 'Paragraph for scrolling.\n\n'.repeat(60) + 'Selection marker backwards.\n\n```js\nconst answer = 42\n```\n' })
