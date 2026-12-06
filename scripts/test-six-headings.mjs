import assert from 'node:assert/strict'
import fs from 'node:fs'
import { desktop } from './test-support/desktop.mjs'
import { clickControl } from './test-support/desktop-actions.mjs'

await desktop(9285, async ({ c, note, cli, button, restart }) => {
  for (const level of [5, 6]) {
    await c.evaluate(level => {
      const el = [...document.querySelectorAll('.ProseMirror > p')].find(p => p.textContent === `Depth ${level}`)
      el.closest('.ProseMirror').focus(); getSelection().collapse(el.firstChild, 0)
    }, level)
    await clickControl(c, { selector: '[aria-label="设置段落格式"]' })
    await clickControl(c, { selector: `.format-menu [role=menuitem]:nth-child(${level + 1})` })
    await c.wait(level => document.querySelector(`.ProseMirror h${level}`)?.textContent === `Depth ${level}`, level)
  }
  await c.key('s','KeyS',83,2); await c.wait(() => !document.querySelector('.dirty-dot'))
  const raw = fs.readFileSync(note,'utf8'); assert(raw.includes('###### Depth 6'))
  for (const source of [true,false]) {
    await c.key('/','Slash',191,2); await c.wait(source => !!document.querySelector(source ? '.source-editor .cm-content' : '.ProseMirror'),source)
    await c.wait(() => document.querySelectorAll('.outline-list button').length === 3)
    await button('Depth 6','.outline-list'); await c.wait(() => document.querySelector('.outline-list .selected')?.textContent === 'Depth 6')
  }
  c = await restart()
  await c.wait(() => document.querySelector('.ProseMirror h6')?.textContent === 'Depth 6' && document.querySelectorAll('.outline-list button').length === 3)
  const outline = cli(['doc','outline','--path',note]); assert.deepEqual(outline.sections.map(s=>s.level),[5,6,6])
  const id = outline.sections[1].section_id
  assert(cli(['doc','read','--path',note,'--section-id',id]).content.includes('old body'))
  cli(['doc','patch','--path',note,'--section-id',id,'--op','replace_body','--content','new body\n','--expected-version',outline.version])
  const after = fs.readFileSync(note,'utf8'); assert(after.startsWith('+++\ntitle = "Outline"\n###### outside the outline\n+++\n')); assert(after.includes('new body')); assert.equal(after.slice(after.indexOf('###### Next')),raw.slice(raw.indexOf('###### Next')))
  console.log('PASS deep headings: create H5/H6, rich/source outline jump, HTTP MCP outline/read/patch with unchanged neighbor')
}, {raw:'+++\ntitle = "Outline"\n###### outside the outline\n+++\n\nDepth 5\n\nDepth 6\n\nold body\n\n###### Next\n\nneighbor\n'})
