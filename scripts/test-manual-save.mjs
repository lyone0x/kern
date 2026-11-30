import assert from 'node:assert/strict'
import fs from 'node:fs'
import { desktop } from './test-support/desktop.mjs'

await desktop(9284, async ({ c, note, button, delay }) => {
  const disk = () => fs.readFileSync(note, 'utf8')
  for (const [index, selector] of ['.ProseMirror', '.source-editor .cm-content'].entries()) {
    if (index) await c.key('/', 'Slash', 191, 2)
    await c.wait(selector => !!document.querySelector(selector), selector)
    await c.evaluate(selector => document.querySelector(selector).focus(), selector)
    await c.key('End', 'End', 35, 2)
    const before = disk(), marker = `manual-save-${index}`
    await c.text(marker)
    await c.wait(() => !!document.querySelector('[aria-selected=true] .dirty-dot'))
    await delay(800) // Beyond the old 250ms debounce.
    assert.equal(disk(), before)
    const snapshot = () => c.evaluate(selector => {
      const editor = document.querySelector(selector)
      return { focus: editor.contains(document.activeElement), offset: getSelection().anchorOffset,
        scroll: editor.closest('.cm-scroller,.rich-scroller').scrollTop }
    }, selector)
    const editing = await snapshot(); assert(editing.focus)
    await c.evaluate(selector => { window.editingBeforeSave = document.querySelector(selector) }, selector)
    await c.key('s', 'KeyS', 83, 2)
    await c.wait(() => !document.querySelector('.dirty-dot'))
    await delay(550) // Include delivery of the file watch event.
    assert(disk().includes(marker)); assert.deepEqual(await snapshot(), editing)
    assert(await c.evaluate(selector => window.editingBeforeSave === document.querySelector(selector), selector))
    await c.key('z', 'KeyZ', 90, 2)
    await c.wait(({ selector, marker }) => !document.querySelector(selector)?.textContent.includes(marker) && !!document.querySelector('.dirty-dot'), { selector, marker })
    assert(disk().includes(marker))
    await c.key('w', 'KeyW', 87, 2); await button('取消', '[role=dialog]')
    assert(disk().includes(marker)); assert(await c.evaluate(() => !!document.querySelector('.dirty-dot')))
    if (!index) { await c.key('s', 'KeyS', 83, 2); await c.wait(() => !document.querySelector('.dirty-dot')); assert(!disk().includes(marker)) }
    else { await c.click('button.window-close'); await button('取消', '[role=dialog]'); await c.key('w','KeyW',87,2); await button('不保存','[role=dialog]'); assert(disk().includes(marker)) }
  }
  console.log('PASS manual save: legacy settings, rich/source save then undo, stable editor/focus/scroll, tab and window guards, disk comparison')
}, { raw: '正文\n', config: { autoSave: true, autoSaveDelay: 250 } })
