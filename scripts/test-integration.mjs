// Cross-feature checks on one native desktop build, with real persisted notes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { desktop } from './test-support/desktop.mjs'

const header = '\ufeff---\r\n# keep this comment\r\ntitle: Original\r\nnested:\r\n  value: 2\r\n---\r\n\r\n'
const body = '# Integration\r\n\r\nBody marker\r\n\r\n![Existing](./.assets/existing.svg)\r\n\r\nEnd\r\n'
const svg = width => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="32"><rect width="${width}" height="32" fill="blue"/></svg>`
const shots = path.resolve('frontend/test-results/integration13')
fs.mkdirSync(shots, { recursive: true })
for (const [width, height] of [[1440, 900], [1280, 820], [1024, 768], [800, 768]]) {
  await desktop(9276, async ({ c, cli, note, notes, back, proc, button, delay }) => {
    const entry = '[aria-label="空间总览 (Ctrl+Shift+A)"]'
    const pointer = async selector => {
      const point = await c.evaluate(selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, selector)
      for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point })
    }
    const task = cli(['task', 'create', '--name', 'Review properties and images'])
    cli(['doc', 'outline', '--path', note, '--task-id', task.id])
    const visit = async () => {
      await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
      await pointer(`[data-space-card="${task.id}"]`); await c.wait(() => !!document.querySelector('[aria-label="Agent 查看区"]'))
      await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
      await pointer('[data-space-card="editor"]'); await c.wait(() => !document.querySelector('#space-overview'))
    }
    const save = async () => { await c.key('s', 'KeyS', 83, 2); await c.wait(() => document.querySelector('.statusbar [role="status"]')?.textContent === '已保存' && !document.querySelector('.dirty-dot')) }
    await c.wait(() => document.querySelector('.kern-image img')?.naturalWidth === 80)
    assert.equal(await c.evaluate(() => innerWidth), width, 'native session window width')
    const dpi = Number(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/test-support/process-tree.ps1', '-OwnerId', String(proc.pid), '-DpiOnly'], { encoding: 'utf8', windowsHide: true }).trim())
    assert.equal(dpi, await c.evaluate(() => devicePixelRatio * 96))
    await c.click('.properties-toggle')
    await c.evaluate(() => { document.querySelector('.properties-editor .cm-content').focus(); window.integrationEditor = document.querySelector('.ProseMirror') })
    await c.key('Home', 'Home', 36, 2); await c.key('ArrowDown', 'ArrowDown', 40); await c.key('End', 'End', 35); await c.text(' human edit')
    await visit()
    await c.wait(() => !!document.activeElement.closest('.properties-editor'))
    assert.equal(await c.evaluate(() => window.integrationEditor === document.querySelector('.ProseMirror')), true)
    assert((await c.evaluate(() => document.querySelector('.properties-editor .cm-content').textContent)).includes('human edit'))
    assert.equal(fs.readFileSync(note, 'utf8'), header + body, 'space navigation must not save')

    if (width === 1440) {
      const second = cli(['task', 'create', '--name', 'Update document title'])
      const baseline = cli(['doc', 'outline', '--path', note, '--task-id', second.id])
      const change = cli(['doc', 'frontmatter', '--path', note, '--set', '{"title":"Agent title"}', '--expected-version', baseline.version, '--task-id', second.id])
      assert.equal(change.status, 'staged'); await c.wait(id => document.querySelector('[data-agent-review]')?.dataset.agentReview === id, change.activityId)
      await button('接受', '[data-agent-review]'); await c.wait(() => !document.querySelector('[data-agent-review]'))
      assert.equal(fs.readFileSync(note, 'utf8'), header + body)
      if (await c.evaluate(() => document.querySelector('.properties-toggle').getAttribute('aria-expanded') === 'false')) await c.click('.properties-toggle')
      await c.wait(() => document.querySelector('.properties-editor .cm-content')?.textContent.includes('Agent title'))
      assert((await c.evaluate(() => document.querySelector('.properties-editor .cm-content').textContent)).includes('human edit'))
      await c.click('.properties-toggle')
      await c.evaluate(async () => {
        const editor = document.querySelector('.ProseMirror'), range = document.createRange()
        editor.focus(); range.selectNodeContents(editor.lastElementChild); range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range)
        // Let the real selectionchange reach ProseMirror before pasting. A
        // synthetic paste in the same JS turn still sees its previous selection.
        await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame)
        const data = new DataTransfer(); data.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="140" height="32"><rect width="140" height="32" fill="blue"/></svg>'], 'cross-feature.svg', { type: 'image/svg+xml' }))
        editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      })
      await visit()
      await c.wait(() => [...document.querySelectorAll('.kern-image img')].some(img => img.naturalWidth === 140))
      await save()
      const saved = fs.readFileSync(note, 'utf8')
      assert(saved.startsWith('\ufeff---\r\n# keep this comment human edit\r\n'))
      assert(/\r\n(?:title|"title"): (?:"Agent title"|Agent title)\r\n/.test(saved))
      assert(saved.includes('\r\nnested:\r\n  value: 2\r\n---\r\n'))
      assert(!saved.slice(0, saved.indexOf('\r\n---\r\n')).includes('![图片]'), 'body image must stay outside properties')
      assert(saved.includes('./.assets/existing.svg')); assert(!/kern-import-|data:image\//.test(saved))
      assert.equal(fs.readdirSync(path.join(notes, '.assets')).length, 2)
      assert.equal(fs.readFileSync(back, 'utf8'), '# Other\nbackground\n')
      // Explicit hidden documents remain authorized and searchable while open.
      const hidden = path.join(notes, '.private', 'hidden.md')
      cli(['doc', 'open', '--path', hidden, '--space', 'human', '--task-id', task.id])
      await c.wait(p => document.querySelector('[role="tab"][aria-selected="true"]')?.title === p && !!document.querySelector('.source-editor .cm-content'), hidden)
      await c.key('/', 'Slash', 191, 2); await c.wait(() => !!document.querySelector('.properties-toggle'))
      await c.key('F', 'KeyF', 70, 10); await c.wait(() => !!document.querySelector('input[role="combobox"]')); await c.text('HiddenIntegrationMarker')
      await c.wait(() => [...document.querySelectorAll('.search-result')].some(r => r.textContent.includes('HiddenIntegrationMarker')))
      await c.key('Escape', 'Escape', 27)
      await c.evaluate(p => [...document.querySelectorAll('[role="tab"]')].find(t => t.title === p).click(), note)
      await c.wait(() => !!document.querySelector('.ProseMirror'))
      cli(['task', 'end', '--task-id', second.id])
      console.log('PASS integrated property draft + second task proposal + immediate image/space navigation + explicit hidden-document search; BOM/CRLF and disk scope retained')
    } else await save()

    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') { await pointer('[aria-label="切换深色"]'); await c.wait(() => document.documentElement.dataset.theme === 'dark') }
      await c.evaluate(() => document.fonts.ready); await delay(120)
      assert.equal(await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await c.screenshot(path.join(shots, `${width}-${theme}-editor.png`))
      await pointer(entry); await c.wait(() => !!document.querySelector('#space-overview'))
      assert.equal(await c.evaluate(() => [...document.querySelectorAll('[data-space-card]')].every(x => { const r = x.getBoundingClientRect(); return r.left >= 6 && r.right <= innerWidth - 6 })), true)
      await c.screenshot(path.join(shots, `${width}-${theme}-spaces.png`))
      await c.key('Escape', 'Escape', 27); await c.wait(() => !document.querySelector('#space-overview'))
    }
    cli(['task', 'end', '--task-id', task.id])
    console.log(`PASS native ${width}x${height}: both themes, properties and task overview, no horizontal overflow; actual DPI ${dpi}`)
  }, { raw: header + body, session: { collapsedRoots: [], window: { width, height } }, prepare({ notes }) {
    fs.mkdirSync(path.join(notes, '.assets')); fs.writeFileSync(path.join(notes, '.assets/existing.svg'), svg(80))
    fs.mkdirSync(path.join(notes, '.private')); fs.writeFileSync(path.join(notes, '.private/hidden.md'), '---\ntitle: Hidden\n---\n\n# Hidden\n\nHiddenIntegrationMarker\n')
  } })
}
