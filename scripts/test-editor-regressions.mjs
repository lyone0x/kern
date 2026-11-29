// Real WebView2 regression coverage for lazy editors, source outlines and document safety.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {desktop} from './test-support/desktop.mjs'

await desktop(9256,async({c,note,back,notes,button,delay})=>{
  await c.key('/','Slash',191,2);await c.wait(()=>!!document.querySelector('.source-editor .cm-content'))
  await c.wait(()=>document.querySelectorAll('.outline-list button').length===3)
  await c.evaluate(()=>{const s=document.querySelector('.source-editor .cm-scroller');s.scrollTop=s.scrollHeight})
  await c.wait(()=>document.querySelector('.outline-list .selected')?.textContent==='Tail')
  await c.evaluate(()=>{const e=document.querySelector('.cm-content');e.focus()});await c.key('End','End',35,2);await c.text('\n中文末尾')
  await c.key('s','KeyS',83,2)
  await c.wait(()=>!document.querySelector('.dirty-dot'))
  assert(fs.readFileSync(note,'utf8').endsWith('\r\n中文末尾'))
  assert(fs.readFileSync(note,'utf8').startsWith('\ufeff---\r\ntitle: keep # exact\r\n---\r\n'))
  await c.click('[data-popover-anchor="about"]')
  const version=JSON.parse((await import('node:child_process')).execFileSync(path.resolve(process.env.KERN_TEST_EXECUTABLE_DIR ?? 'dist','kern-cli.exe'),['--version'],{encoding:'utf8'})).data.version
  assert((await c.evaluate(()=>document.querySelector('.about-brand').textContent)).includes(version))
  await c.key('Escape','Escape',27)
  // External changes must refresh clean tabs and preserve local input on conflicts.
  fs.appendFileSync(note,'\r\n## Reloaded\r\nexternal clean')
  await c.wait(()=>document.querySelector('.outline-list')?.textContent.includes('Reloaded'))
  await c.evaluate(()=>document.querySelector('.cm-content').focus());await c.key('End','End',35,2)
  await c.wait(()=>document.querySelector('.cm-content')?.textContent.includes('external clean'))
  await c.text('\nlocal pending')
  const external=fs.readFileSync(note,'utf8')+'\r\nexternal racing';fs.writeFileSync(note,external)
  await c.wait(()=>[...document.querySelectorAll('.editor-banner button')].some(b=>b.textContent==='保留当前'))
  assert.equal(fs.readFileSync(note,'utf8'),external)
  await button('保留当前');await c.key('s','KeyS',83,2);await c.wait(()=>!document.querySelector('.dirty-dot'))
  assert(fs.readFileSync(note,'utf8').includes('local pending'))
  // Lazy rich editor, immediate mode switch, source save, clean reopen, GFM/math/diagram.
  await c.evaluate(back=>[...document.querySelectorAll('[role="tab"]')].find(t=>t.title===back).click(),back)
  await c.wait(()=>!!document.querySelector('.ProseMirror[contenteditable="true"]'))
  await c.wait(()=>!!document.querySelector('.katex'))
  await c.wait(()=>document.querySelector('.kern-diagram img')?.naturalWidth>0)
  await button('下方加行','.kern-table-tools');await button('右侧加列','.kern-table-tools');await button('列居中','.kern-table-tools')
  assert.equal(await c.evaluate(()=>document.querySelector('.ProseMirror table').rows.length),3)
  assert.equal(await c.evaluate(()=>document.querySelector('.ProseMirror table').rows[0].cells.length),3)
  await c.evaluate(()=>{const e=document.querySelector('.ProseMirror');e.focus();const r=document.createRange();r.selectNodeContents(e);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r)})
  await c.text('Rich末尾')
  await c.evaluate(()=>{
    const d=new DataTransfer();d.setData('text/html','<p style="color:red" onclick="window.bad=true">网页 <strong>粗体</strong> <a href="https://example.org">链接</a><script>window.bad=true</script></p>')
    d.setData('text/plain','网页 粗体 链接');document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}))
  })
  // Import through the editor's real paste handler, not a direct asset-service call.
  await c.evaluate(()=>{
    const d=new DataTransfer();d.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="blue"/></svg>'],'qa.svg',{type:'image/svg+xml'}))
    document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}))
  })
  await c.wait(()=>document.querySelector('.kern-image img')?.naturalWidth>0)
  await c.key('/','Slash',191,2)
  await c.wait(()=>document.querySelector('.cm-content')?.textContent.includes('Rich末尾'))
  await c.key('s','KeyS',83,2);await c.wait(()=>!document.querySelector('.dirty-dot'))
  const rich=fs.readFileSync(back,'utf8');assert(rich.includes('$x^2$'));assert(rich.includes('```mermaid'));assert(rich.includes('|'));assert(rich.includes('Rich末尾'));assert(rich.includes('**粗体**'));assert(!rich.includes('onclick'));assert(!rich.includes('<script'));assert(rich.includes('./.assets/'));assert(!rich.includes('kern-import-'));assert.equal(fs.readdirSync(path.join(notes,'.assets')).length,1)
  // Theme changes must not replace the live editor or disturb selection.
  await c.evaluate(()=>{window.__qaEditor=document.querySelector('.cm-content');window.__qaSelection=getSelection().toString()})
  await c.click('[aria-label="切换深色"]')
  assert(await c.evaluate(()=>window.__qaEditor===document.querySelector('.cm-content')))
  await c.key('/','Slash',191,2);await c.wait(()=>!!document.querySelector('.ProseMirror'))
  await c.wait(()=>!!document.querySelector('.kern-diagram img'))
  assert.equal(fs.readFileSync(back,'utf8'),rich)
  // Large parser installation after typing must leave the latest draft and undo intact.
  await c.click('[data-tree-path$="large.md"]')
  await c.wait(()=>document.querySelector('.source-editor .cm-line')?.textContent==='# Large')
  await c.evaluate(()=>document.querySelector('.cm-content').focus());await c.key('Home','Home',36,2);await c.text('early ')
  await delay(500);await c.key('z','KeyZ',90,2)
  await c.wait(()=>document.querySelector('.source-editor .cm-line')?.textContent==='# Large')
  await c.key('End','End',35,2);await c.text('\nlarge saved');await c.key('s','KeyS',83,2);await c.wait(()=>!document.querySelector('.dirty-dot'))
  assert(fs.readFileSync(path.join(notes,'large.md'),'utf8').endsWith('\nlarge saved'))
  // Real inline file operations preserve a dirty draft when the path changes.
  await c.click('[aria-label="Notes 操作"]');await button('新建文档','[role="menu"]')
  await c.wait(()=>document.activeElement?.getAttribute('aria-label')==='新建文档名称')
  await c.evaluate(()=>{const e=document.activeElement;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'created.md');e.dispatchEvent(new Event('input',{bubbles:true}))});await c.key('Enter','Enter',13)
  await c.wait(()=>document.querySelector('[role="tab"][aria-selected="true"]')?.title.endsWith('created.md'))
  await c.wait(()=>!!document.querySelector('.ProseMirror'))
  await c.evaluate(()=>document.querySelector('.ProseMirror').focus());await c.text('draft through rename')
  await c.evaluate(()=>document.querySelector('[data-tree-path$="created.md"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:80,clientY:150})))
  await button('重命名','[role="menu"]');await c.wait(()=>document.activeElement?.getAttribute('aria-label')==='重命名')
  await c.evaluate(()=>{const e=document.activeElement;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'renamed.md');e.dispatchEvent(new Event('input',{bubbles:true}))});await c.key('Enter','Enter',13)
  await c.wait(()=>document.querySelector('[role="tab"][aria-selected="true"]')?.title.endsWith('renamed.md'))
  await c.key('s','KeyS',83,2);await c.wait(()=>!document.querySelector('.dirty-dot'))
  assert(fs.readFileSync(path.join(notes,'renamed.md'),'utf8').includes('draft through rename'));assert(!fs.existsSync(path.join(notes,'created.md')))
  const grown='word '.repeat(105000)+'growth-marker'
  await c.evaluate(()=>document.querySelector('.ProseMirror').focus());await c.key('End','End',35,2);await c.text(grown);await c.key('s','KeyS',83,2)
  await c.wait(()=>!!document.querySelector('.source-editor .cm-content') && !document.querySelector('.dirty-dot'))
  assert(fs.readFileSync(path.join(notes,'renamed.md'),'utf8').includes('growth-marker'))
  assert((await c.evaluate(()=>document.querySelector('.editor-banner').textContent)).includes('文件较大'))
  console.log('PASS editor regression: saving past large threshold selects source, table controls, clean HTML paste, real image import, inline create/rename, source outline follows scroll, BOM/CRLF, external refresh/conflict, tag version, lazy rich/source, math/Mermaid/GFM, late typing, theme instance, large input/undo/save')
},{raw:'\ufeff---\r\ntitle: keep # exact\r\n---\r\n# First\r\n'+('paragraph\r\n'.repeat(60))+'## Middle\r\n'+('paragraph\r\n'.repeat(60))+'## Tail\r\n'+('tail paragraph\r\n'.repeat(60))+'end',session:{collapsedRoots:[]},prepare:({notes,back})=>{
 fs.writeFileSync(back,'# Extensions\n\n$x^2$\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```mermaid\nflowchart LR\n  A-->B\n```\n\nend\n')
 fs.writeFileSync(path.join(notes,'large.md'),'# Large\n'+'line\n'.repeat(6000))
}})
