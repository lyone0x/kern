// Real Wails/WebView2 acceptance for the shared properties/body document.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktop } from './test-support/desktop.mjs'

const header = '\ufeff--- \r\n# 保留注释\r\nz: "最后"\r\ntitle: Demo\r\nnested:\r\n  value: 2\r\ntext: |\r\n  one\r\n  two\r\n\r\n---\t\r\n\r\n'
const body = '# Body\r\n\r\noriginal\r\n'
const options = { executableDir: process.env.KERN_TEST_EXECUTABLE_DIR, raw: header + body,
  session: { leftOpen: true, rightOpen: true, collapsedRoots: [], window: { width: 1280, height: 820 } },
  prepare({ notes }) {
    for (const [name, content] of Object.entries({
      'toml.md': '+++\n# Keep\nz = "last"\n[section]\nvalue = 2\n+++\n\n# TOML\n\nBody\n',
      'invalid.md': '---\nvalue: [broken\n---\n\n# Invalid\n\nBody\n',
      'unclosed.md': '---\ntitle: Missing fence\n# Do not guess\n',
      'empty.md': '---\n---',
      'normal.md': '---\n\nOrdinary prose\n',
    })) fs.writeFileSync(path.join(notes, name), content)
  } }
await desktop(9265, async fixture => {
  let { c } = fixture
  const { note, notes, back, cli, button, delay, restart } = fixture
  const dirty = () => c.evaluate(() => !!document.querySelector('[role="tab"][aria-selected="true"] .dirty-dot'))
  const save = async () => { await c.key('s', 'KeyS', 83, 2); await c.wait(() => !document.querySelector('[role="tab"][aria-selected="true"] .dirty-dot')) }
  const endBody = async () => { await c.evaluate(() => { const e = document.querySelector('.ProseMirror > p:last-child'); e.closest('.ProseMirror').focus(); const r = document.createRange(); r.selectNodeContents(e); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r) }) }
  const editComment = async text => {
    if (await c.evaluate(() => document.querySelector('.properties-toggle').getAttribute('aria-expanded') === 'false')) await c.click('.properties-toggle')
    await c.evaluate(() => document.querySelector('.properties-editor .cm-content').focus())
    await c.key('Home', 'Home', 36, 2); await c.key('ArrowDown', 'ArrowDown', 40); await c.key('End', 'End', 35); await c.text(text)
  }
  const switchMode = async source => { await c.key('/', 'Slash', 191, 2); await c.wait(s => !!document.querySelector(s), source ? '.source-editor .cm-content' : '.ProseMirror') }
  const selectTab = async file => { await c.evaluate(p => [...document.querySelectorAll('[role="tab"]')].find(t => t.title === p).click(), file); await c.wait(() => !!document.querySelector('.ProseMirror')) }
  const openNote = async name => { await c.click(`[data-tree-path$="${name}"]`); await c.wait(n => document.querySelector('[role="tab"][aria-selected="true"]')?.title.endsWith(n) && !!document.querySelector('.ProseMirror'), name) }

  await c.wait(() => !!document.querySelector('.properties-toggle'))
  assert.equal(await c.evaluate(() => document.querySelector('.properties-toggle').getAttribute('aria-expanded')), 'false')
  assert.equal(await c.evaluate(() => document.querySelector('.properties-toggle').getBoundingClientRect().height), 28)
  await c.click('.properties-toggle'); await c.wait(() => !!document.querySelector('.properties-editor .cm-content'))
  assert.equal(await dirty(), false)
  await c.click('.properties-toggle'); await switchMode(true); await switchMode(false)
  assert.equal(await dirty(), false); assert.equal(fs.readFileSync(note, 'utf8'), header + body)
  await endBody(); await c.text(' 正文修改'); await save()
  assert.equal(fs.readFileSync(note, 'utf8'), header + body.replace('original', 'original 正文修改'))
  await editComment(' 新注释')
  await c.key('z', 'KeyZ', 90, 2); await c.wait(() => !document.querySelector('[role="tab"][aria-selected="true"] .dirty-dot'))
  await c.key('y', 'KeyY', 89, 2); await c.wait(() => !!document.querySelector('[role="tab"][aria-selected="true"] .dirty-dot'))
  await save()
  assert.equal(fs.readFileSync(note, 'utf8'), (header + body.replace('original', 'original 正文修改')).replace('# 保留注释', '# 保留注释 新注释'))
  await c.click('.properties-toggle'); await c.key('f', 'KeyF', 70, 2); await c.click('[aria-label="在文档中查找"]'); await c.text('最后'); await c.key('Enter', 'Enter', 13)
  await c.wait(() => document.querySelector('.properties-toggle').getAttribute('aria-expanded') === 'true')
  assert.equal(await dirty(), false)
  await c.click('[aria-label="展开替换"]'); await c.evaluate(() => document.querySelector('[aria-label="替换为"]').focus()); await c.text('末项'); await button('全部替换', '.find-bar')
  await c.key('Escape', 'Escape', 27); await save(); assert(fs.readFileSync(note, 'utf8').includes('z: "末项"'))
  // Native copy/paste must use raw property text, never the folded label.
  await c.evaluate(() => document.querySelector('.properties-editor .cm-content').focus()); await c.key('Home', 'Home', 36, 2); await c.key('ArrowDown', 'ArrowDown', 40); await c.key('Home', 'Home', 36); await c.key('End', 'End', 35, 8)
  const copied = await c.evaluate(() => getSelection().toString()); assert(copied.includes('保留注释'))
  await c.key('c', 'KeyC', 67, 2); await c.key('End', 'End', 35); await c.key('v', 'KeyV', 86, 2)
  await c.wait(t => document.querySelector('.properties-editor .cm-content')?.textContent.includes(t + t), copied)
  await c.key('z', 'KeyZ', 90, 2); await c.wait(() => !document.querySelector('[role="tab"][aria-selected="true"] .dirty-dot'))
  await editComment(' 最后输入'); await selectTab(back); await selectTab(note); await save()
  assert(fs.readFileSync(note, 'utf8').includes('最后输入'))

  // Clean external edits refresh the complete document; conflicting edits keep the draft.
  let saved = fs.readFileSync(note, 'utf8')
  fs.writeFileSync(note, saved.replace('title: Demo', 'title: External'))
  await delay(350)
  if (await c.evaluate(() => document.querySelector('.properties-toggle').getAttribute('aria-expanded') === 'false')) await c.click('.properties-toggle')
  await c.wait(() => document.querySelector('.properties-editor .cm-content')?.textContent.includes('External'))
  await editComment(' 本地草稿')
  saved = fs.readFileSync(note, 'utf8')
  const external = saved.replace('title: External', 'title: Changed')
  fs.writeFileSync(note, external)
  await c.wait(() => [...document.querySelectorAll('.editor-banner button')].some(b => b.textContent === '保留当前'))
  assert.equal(fs.readFileSync(note, 'utf8'), external)
  await button('保留当前', '.editor-banner'); await save()
  assert(fs.readFileSync(note, 'utf8').includes('本地草稿'))
  assert(fs.readFileSync(note, 'utf8').includes('title: External'))

  // Agent changes stage against the entire dirty document, and acceptance changes only the draft.
  await editComment(' 人工保留')
  const beforeAgent = fs.readFileSync(note, 'utf8')
  const metadata = value => { const d = cli(['doc', 'outline', '--path', note]); return cli(['doc', 'frontmatter', '--path', note, '--set', JSON.stringify({ title: value }), '--expected-version', d.version]) }
  assert.equal(metadata('Agent proposal').status, 'staged')
  await c.wait(() => !!document.querySelector('[data-agent-review]'))
  await button('接受', '[data-agent-review]')
  await c.wait(() => !document.querySelector('[data-agent-review]'))
  if (await c.evaluate(() => document.querySelector('.properties-toggle').getAttribute('aria-expanded') === 'false')) await c.click('.properties-toggle')
  await c.wait(() => document.querySelector('.properties-editor .cm-content')?.textContent.includes('Agent proposal'))
  assert((await c.evaluate(() => document.querySelector('.properties-editor .cm-content').textContent)).includes('人工保留'))
  assert.equal(fs.readFileSync(note, 'utf8'), beforeAgent)
  await save()
  await editComment(' 拒绝建议测试')
  const beforeReject = fs.readFileSync(note, 'utf8')
  assert.equal(metadata('Reject me').status, 'staged'); await c.wait(() => !!document.querySelector('[data-agent-review]'))
  await button('保留当前', '[data-agent-review]'); await c.wait(() => !document.querySelector('[data-agent-review]')); await save()
  assert(!fs.readFileSync(note, 'utf8').includes('Reject me')); assert(fs.readFileSync(note, 'utf8').includes('拒绝建议测试'))
  assert(fs.readFileSync(note, 'utf8').includes('Agent proposal')); assert.notEqual(fs.readFileSync(note, 'utf8'), beforeReject)

  // Save failure must leave the complete property draft available for retry.
  await editComment(' 失败保护')
  saved = fs.readFileSync(note, 'utf8'); fs.chmodSync(note, 0o444)
  try {
    await c.key('s', 'KeyS', 83, 2); await c.wait(() => document.querySelector('.editor-banner.error')?.textContent.includes('只读'))
    assert.equal(await dirty(), true); assert.equal(fs.readFileSync(note, 'utf8'), saved)
  } finally { fs.chmodSync(note, 0o644) }
  await save(); assert(fs.readFileSync(note, 'utf8').includes('失败保护'))

  // Complete error boundaries do not lock preview, and malformed input is not repaired automatically.
  await openNote('invalid.md'); await c.wait(() => document.querySelector('.properties-message')?.textContent.includes('语法有误'))
  await endBody(); await c.text(' editable'); await save()
  assert.equal(fs.readFileSync(path.join(notes, 'invalid.md'), 'utf8'), '---\nvalue: [broken\n---\n\n# Invalid\n\nBody editable\n')
  await openNote('toml.md'); await c.wait(() => document.querySelector('.properties-toggle')?.textContent.includes('TOML'))
  const toml = fs.readFileSync(path.join(notes, 'toml.md'), 'utf8')
  await editComment(' copied'); await save()
  assert.equal(fs.readFileSync(path.join(notes, 'toml.md'), 'utf8'), toml.replace('# Keep', '# Keep copied'))
  await openNote('unclosed.md'); await c.wait(() => document.querySelector('.properties-message')?.textContent.includes('缺少结束分隔符'))
  assert.equal(await c.evaluate(() => document.querySelectorAll('.outline-list button').length), 0)
  await switchMode(true); await delay(250); assert.equal(await c.evaluate(() => document.querySelectorAll('.outline-list button').length), 0); await switchMode(false)
  await c.click('.properties-toggle'); await c.evaluate(() => document.querySelector('.properties-editor .cm-content').focus()); await c.key('End', 'End', 35, 2); await c.text('---\n\n# Repaired\n\nBody\n'); await save()
  await switchMode(true); await switchMode(false); await c.wait(() => document.querySelector('.ProseMirror h1')?.textContent === 'Repaired')
  await openNote('normal.md'); assert.equal(await c.evaluate(() => !!document.querySelector('.properties-toggle')), false)
  assert.equal(await dirty(), false)

  // Adding/removing metadata in source must immediately adapt preview without a lock.
  await switchMode(true); await c.evaluate(() => document.querySelector('.source-editor .cm-content').focus()); await c.key('Home', 'Home', 36, 2); await c.text('+++\ntitle = "New properties"\n+++\n\n')
  await switchMode(false); await c.wait(() => document.querySelector('.properties-toggle')?.textContent.includes('TOML')); await save()
  await c.click('.properties-toggle'); await c.evaluate(() => document.querySelector('.properties-editor .cm-content').focus()); await c.key('a', 'KeyA', 65, 2); await c.key('Backspace', 'Backspace', 8)
  await switchMode(true); await switchMode(false); assert.equal(await c.evaluate(() => !!document.querySelector('.properties-toggle')), false); await save()
  assert.equal(fs.readFileSync(path.join(notes, 'normal.md'), 'utf8'), '---\n\nOrdinary prose\n')
  await openNote('empty.md'); await c.wait(() => !!document.querySelector('.properties-toggle')); assert.equal(await dirty(), false)
  await endBody(); await c.text('New body'); await save(); assert.equal(fs.readFileSync(path.join(notes, 'empty.md'), 'utf8'), '---\n---\n\nNew body\n')

  // Chinese composition and Ctrl+/ cannot unmount the focused property editor.
  await selectTab(note); await editComment(' ')
  await c.send('Input.imeSetComposition', { text: '中文组合', selectionStart: 4, selectionEnd: 4 })
  await c.key('/', 'Slash', 191, 2); assert.equal(await c.evaluate(() => !!document.querySelector('.ProseMirror')), true)
  await c.text('中文组合'); await switchMode(true); await c.wait(() => document.querySelector('.source-editor .cm-content')?.textContent.includes('中文组合')); await switchMode(false); await save()
  saved = fs.readFileSync(note, 'utf8')
  c = await restart()
  await c.wait(() => !!document.querySelector('.properties-toggle'))
  assert.equal(await c.evaluate(() => document.querySelector('.properties-toggle').getAttribute('aria-expanded')), 'false')
  await c.click('.properties-toggle'); await c.wait(() => document.querySelector('.properties-editor .cm-content')?.textContent.includes('失败保护'))
  assert.equal(fs.readFileSync(note, 'utf8'), saved); assert.equal(await dirty(), false)
  await delay(100)
  console.log('PASS properties: exact BOM/CRLF, no-op folding/modes, raw body preservation, edits/undo/redo/find, last input, external reload/conflict, Agent accept/reject, save failure, TOML/errors/repair, restart')
}, options)
