import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {desktop} from './test-support/desktop.mjs'

// Run against the compiled Wails window. Old previews, late scans or changes to
// a disk file must not replace the latest query or the open human draft.
await desktop(9255, async ({c,note,raw,delay}) => {
  await c.key('/','Slash',191,2);await c.wait(()=>!!document.querySelector('.source-editor .cm-content'))
  await c.evaluate(()=>document.querySelector('.cm-content').focus()); await c.key('End','End',35,2); await c.text('private-query-NEW'); await c.wait(()=>!!document.querySelector('.dirty-dot'))
  await c.key('F','KeyF',70,10); await c.wait(()=>!!document.querySelector('input[role="combobox"]'))
  const type=async s=>c.evaluate(s=>{const i=document.querySelector('input[role="combobox"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,s);i.dispatchEvent(new Event('input',{bubbles:true}))},s)
  await type('common-query-OLD');await c.wait(()=>document.querySelector('.result-preview')?.textContent.includes('common-query-OLD'));await type('private-query-NEW');await c.wait(()=>document.querySelector('.result-preview')?.textContent.includes('private-query-NEW'));await delay(170);assert.equal(await c.evaluate(()=>document.querySelectorAll('.search-result').length),1);assert(!(await c.evaluate(()=>document.querySelector('.search-results').textContent)).includes('common-query-OLD'))
  await c.click('.search-result');await c.wait(()=>!document.querySelector('.search-popover'));assert.equal(await c.evaluate(()=>document.querySelector('[role="tab"][aria-selected=true]').title),note);assert.equal(fs.readFileSync(note,'utf8'),raw)
  // A large-file edit immediately after mount must survive deferred language installation.
  await c.wait(()=>!!document.querySelector('[data-tree-path$="large.md"]'))
  await c.evaluate(()=>new Promise((resolve,reject)=>{
    const watch=new MutationObserver(()=>{
      const editor=document.querySelector('.source-editor .cm-content')
      if(editor?.querySelector('.cm-line')?.textContent!=='# Large QA')return
      watch.disconnect();clearTimeout(timer);editor.focus()
      if(!document.execCommand('insertText',false,'edited '))reject(Error('early input was not accepted'));else resolve(true)
    })
    const timer=setTimeout(()=>{watch.disconnect();reject(Error('editor did not mount'))},10000)
    watch.observe(document.querySelector('.editor-card'),{childList:true,subtree:true});document.querySelector('[data-tree-path$="large.md"]').click()
  }))
  await c.wait(()=>document.querySelector('.source-editor .cm-content').textContent.startsWith('edited # Large QA'))
  await c.wait(()=>document.querySelector('.outline-list')?.textContent.includes('After highlight'))
  await c.key('z','KeyZ',90,2);await c.wait(()=>document.querySelector('.source-editor .cm-content').textContent.startsWith('# Large QA'));await c.wait(()=>document.querySelector('.outline-list')?.textContent.includes('Large QA'))
  console.log('PASS search UI: partial result, replaced query, final result and editor focus, private draft not written, large editor edit/undo/outline')
}, {prepare:({notes})=>{const dir=path.join(notes,'Scan');fs.mkdirSync(dir);for(let i=0;i<256;i++)fs.writeFileSync(path.join(dir,`n${i}.md`),'common-query-OLD\n');fs.writeFileSync(path.join(notes,'large.md'),'# Large QA\n## After highlight\n'+'0123456789\n'.repeat(5200));return {collapsedRoots:[]}}})
