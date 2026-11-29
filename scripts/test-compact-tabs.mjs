import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktop } from './test-support/desktop.mjs'

const reports=path.resolve('frontend/test-results/compact-tabs14')
fs.mkdirSync(reports,{recursive:true})
for(const width of (process.env.KERN_TAB_TEST_WIDTH ? [Number(process.env.KERN_TAB_TEST_WIDTH)] : [1440,800])) await desktop(9277,async({c,notes,note,raw,delay,button,cli})=>{
  const pointer=async(selector,type='click')=>{
    const point=await c.evaluate(async s=>{const target=document.querySelector(s);target.scrollIntoView({block:'nearest',inline:'nearest'});await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);const r=target.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!target.contains(document.elementFromPoint(x,y)))throw Error('Tab target is covered: '+s);return{x,y}},selector)
    if(type==='hover')return c.send('Input.dispatchMouseEvent',{type:'mouseMoved',...point})
    for(const event of ['mousePressed','mouseReleased'])await c.send('Input.dispatchMouseEvent',{type:event,button:type==='middle'?'middle':'left',clickCount:1,...point})
  }
  const layout=()=>c.evaluate(()=>{
    const strip=document.querySelector('.editable-tabs'),r=strip.getBoundingClientRect()
    return{compact:strip.classList.contains('compact'),width:strip.clientWidth,scroll:strip.scrollWidth,left:strip.scrollLeft,overflow:document.documentElement.scrollWidth>innerWidth,
      tabs:[...strip.querySelectorAll('.tab')].map(t=>{const b=t.querySelector('[role=tab]'),close=t.querySelector('.tab-close'),box=t.getBoundingClientRect();return{active:b.getAttribute('aria-selected')==='true',title:b.title,label:b.getAttribute('aria-label'),text:getComputedStyle(b.querySelector('span')).display,close:getComputedStyle(close).display,opacity:getComputedStyle(close).opacity,width:box.width,visible:box.left>=r.left-1&&box.right<=r.right+1}})}
  })
  await c.wait(()=>document.querySelector('.editable-tabs')?.classList.contains('compact'))
  let state=await layout();assert(!state.overflow);assert.equal(state.tabs.length,18);assert(state.tabs.every(t=>t.text==='none'&&t.label&&t.width>=28));assert.equal(state.tabs.filter(t=>t.close!=='none').length,1)
  if(width===1440)assert(state.tabs.every(t=>t.visible),'18 icons should fit without hiding tabs')
  // Hovering an inactive icon never turns it into a close target.
  await pointer('.editable-tabs .tab:not(.selected) [role=tab]','hover')
  state=await layout();assert(state.tabs.filter(t=>!t.active).every(t=>t.close==='none'))
  await pointer('.editable-tabs .tab:not(.selected) [role=tab]')
  state=await layout();assert(state.tabs.find(t=>t.active).close==='flex');assert(state.tabs.find(t=>t.active).visible)
  await c.key('Tab','Tab',9,2);await delay(60);assert((await layout()).tabs.find(t=>t.active).visible)
  await c.key('Tab','Tab',9,10);await delay(60);assert((await layout()).tabs.find(t=>t.active).visible)
  await pointer('.editable-tabs .tab.selected .tab-close');await c.wait(()=>document.querySelectorAll('.editable-tabs .tab').length===17)
  await pointer('.editable-tabs .tab.selected [role=tab]','middle');await c.wait(()=>document.querySelectorAll('.editable-tabs .tab').length===16)
  // Keyboard navigation to the last icon scrolls it into view at narrow widths.
  const files=await c.evaluate(()=>[...document.querySelectorAll('.editable-tabs [role=tab]')].map(t=>t.title))
  await c.evaluate(file=>[...document.querySelectorAll('.editable-tabs [role=tab]')].find(t=>t.title===file).click(),files.at(-1))
  await delay(80);assert((await layout()).tabs.find(t=>t.active).visible)
  if(width===800){
    state=await layout();assert(state.scroll>state.width)
    const p=await c.evaluate(()=>{const r=document.querySelector('.editable-tabs').getBoundingClientRect();return{x:r.x+30,y:r.y+10}})
    await c.send('Input.dispatchMouseEvent',{type:'mouseWheel',deltaX:0,deltaY:-1000,...p});await delay(100)
    assert((await layout()).left<state.left,'wheel can reach the earlier icons')
    await c.key('Tab','Tab',9,2);await delay(80);assert((await layout()).tabs.find(t=>t.active).visible)
  }
  await c.key('n','KeyN',78,2);await c.wait(()=>document.querySelector('[role=tab][aria-selected=true]')?.textContent.includes('未命名'))
  await c.wait(()=>!!document.querySelector('.ProseMirror'))
  await c.evaluate(()=>document.querySelector('.ProseMirror').focus());await c.text('保留紧凑标签草稿')
  await c.wait(()=>!!document.querySelector('.tab.selected .dirty-dot'))
  assert((await layout()).tabs.find(t=>t.active).title.includes('未命名'))
  await pointer('.editable-tabs .tab.selected .tab-close');await c.wait(()=>!!document.querySelector('[role=dialog]'))
  await button('取消','[role=dialog]');await c.wait(()=>!document.querySelector('[role=dialog]'))
  assert((await c.evaluate(()=>document.querySelector('.ProseMirror').textContent)).includes('保留紧凑标签草稿'))
  await c.screenshot(path.join(reports,`${width}-light.png`))
  await pointer('[aria-label="切换深色"]');await c.wait(()=>document.documentElement.dataset.theme==='dark');await delay(100)
  await c.screenshot(path.join(reports,`${width}-dark.png`))
  await c.key('w','KeyW',87,2);await c.wait(()=>!!document.querySelector('[role=dialog]'));await button('不保存','[role=dialog]')
  while(await c.evaluate(()=>document.querySelectorAll('.editable-tabs .tab').length)>3){await c.key('w','KeyW',87,2);await delay(40)}
  await c.wait(()=>!document.querySelector('.editable-tabs').classList.contains('compact'))
  state=await layout();assert(state.tabs.every(t=>t.text!=='none'))
  assert.equal(fs.readFileSync(note,'utf8'),raw)
  // Task documents reuse the same compact layout without introducing close UI.
  const task=cli(['task','create','--name','Many document review'])
  for(const file of fs.readdirSync(notes).filter(f=>f.startsWith('many-')))cli(['doc','outline','--path',path.join(notes,file),'--task-id',task.id])
  await pointer('[aria-label="空间总览 (Ctrl+Shift+A)"]');await c.wait(()=>!!document.querySelector('#space-overview'));await pointer(`[data-space-card="${task.id}"]`)
  await c.wait(()=>document.querySelector('[aria-label="Agent 文档"]')?.classList.contains('compact'))
  assert.equal(await c.evaluate(()=>document.querySelectorAll('[aria-label="Agent 文档"] .tab-close').length),0)
  cli(['task','end','--task-id',task.id])
  console.log(`PASS compact tabs ${width}: 18 titles compress, inactive hover has no close, selection/keyboard/wheel remain reachable, close/cancel preserves draft, normal labels return and Agent tabs share layout`)
},{raw:'# Original\nUnchanged note\n',prepare({notes,note}){
  const files=Array.from({length:17},(_,i)=>path.join(notes,`many-${String(i+1).padStart(2,'0')}-长文档名称.md`));for(const file of files)fs.writeFileSync(file,'# Document\nUnchanged content\n')
  return{tabs:[note,...files],activePath:note,window:{width,height:820},collapsedRoots:[notes]}
}})
