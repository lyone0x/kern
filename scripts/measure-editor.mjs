// Run after make dev. --dpi 125 asserts the actual monitor scale; it never changes it.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {desktop} from './test-support/desktop.mjs'

const {values} = parseArgs({options: {dpi: {type:'string'}, 'bin-dir': {type:'string'}, 'dpi-only': {type:'boolean',default:false}}})
if (values.dpi && !['100','125','150','200'].includes(values.dpi)) throw Error('Expected --dpi 100, 125, 150 or 200')
const fixture = {executableDir:values['bin-dir']}, times = {}
const screenshots = path.resolve('frontend/test-results')
fs.mkdirSync(screenshots, {recursive:true})
const body = ('A Markdown line ' + '0123456789'.repeat(9) + '\n').repeat(6000)
const large = n => `# PerfLarge${n}\n${body}`
const rounded = n => +n.toFixed(2)
function prepareDocuments({notes,note,back}) {
  const extra = path.join(notes,'extra.md'), dir = path.join(notes,'Medium')
  fs.writeFileSync(extra,'# Extra\nplain'); fs.mkdirSync(dir)
  for(let i=0;i<3;i++) fs.writeFileSync(path.join(notes,`large${i}.md`),large(i))
  for(let i=0;i<256;i++) fs.writeFileSync(path.join(dir,`n${i}.md`),'# Note\n'+'sample paragraph\n'.repeat(64)+(i===16?'distinctive-hit\n':''))
  return {tabs:[note,back,extra],activePath:note,collapsedRoots:[]}
}
async function query(c,full,value,n) {
  await c.key(full?'F':'p',full?'KeyF':'KeyP',full?70:80,full?10:2)
  await c.wait(()=>!!document.querySelector('input[role="combobox"]'))
  const ms = await c.evaluate(({value,n})=>new Promise((resolve,reject)=>{
    const input = document.querySelector('input[role="combobox"]'), start = performance.now()
    const watch = new MutationObserver(()=>{
      const hits = document.querySelectorAll('.search-result')
      if (hits.length !== n || !hits[0].textContent.includes(value)) return
      clearTimeout(timer); watch.disconnect(); resolve(performance.now()-start)
    })
    const timer = setTimeout(()=>{watch.disconnect(); reject(Error('query did not produce expected results'))},12000)
    watch.observe(document.querySelector('.search-popover'),{childList:true,subtree:true,attributes:true})
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value)
    input.dispatchEvent(new Event('input',{bubbles:true}))
  }),{value,n})
  await c.key('Escape','Escape',27); return rounded(ms)
}
async function openLarge(c,i) {
  return rounded(await c.evaluate(i=>new Promise((resolve,reject)=>{
    const name = `large${i}.md`, row = document.querySelector(`[data-tree-path$="${name}"]`)
    const start = performance.now(), watch = new MutationObserver(()=>{
      const editor = document.querySelector('.source-editor .cm-content')
      if (!document.querySelector('[role="tab"][aria-selected="true"]')?.title.endsWith(name) ||
          !editor?.isContentEditable || editor.querySelector('.cm-line')?.textContent !== `# PerfLarge${i}`) return
      watch.disconnect(); clearTimeout(timer); resolve(performance.now()-start)
    })
    const timer = setTimeout(()=>{watch.disconnect(); reject(Error('target document is not editable'))},10000)
    watch.observe(document.querySelector('.app'),{attributes:true,subtree:true,childList:true,characterData:true}); row.click()
  }),i))
}
function measureScroll() {
  return new Promise(resolve=>{
    const el = document.querySelector('.source-editor .cm-scroller'), intervals = []
    let last, start
    function move(t) {
      start ??= t; if(last!==undefined) intervals.push(t-last); last=t; el.scrollTop+=55
      if(t-start<2000) {requestAnimationFrame(move);return}
      const sum=intervals.reduce((a,b)=>a+b,0), sorted=[...intervals].sort((a,b)=>a-b)
      resolve({count:intervals.length,fps:+(intervals.length*1000/sum).toFixed(1),p95Ms:+sorted[Math.floor(sorted.length*.95)].toFixed(2),scroll:el.scrollTop,renderedLines:document.querySelectorAll('.source-editor .cm-line').length})
    }
    requestAnimationFrame(move)
  })
}
async function checkDisplay(c,proc) {
  times.dpr=await c.evaluate(()=>devicePixelRatio)
  times.nativeDpi=Number(execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/test-support/process-tree.ps1','-OwnerId',String(proc.pid),'-DpiOnly'],{encoding:'utf8'}).trim())
  assert.equal(times.nativeDpi,96*times.dpr,'WebView zoom / DPR does not match native HWND')
  const percent=Math.round(times.nativeDpi*100/96); if(values.dpi) assert.equal(percent,Number(values.dpi),'monitor is not set to requested DPI')
  times.frameCSS=await c.evaluate(()=>({title:document.querySelector('.titlebar').getBoundingClientRect().height,status:document.querySelector('.statusbar').getBoundingClientRect().height,logo:document.querySelector('.titlebar img').getBoundingClientRect().width,treeRow:document.querySelector('.file-row').getBoundingClientRect().height}))
  assert.deepEqual(times.frameCSS,{title:38,status:26,logo:18,treeRow:28})
  // Capture stable native rendering rather than a frame partway through the
  // theme's 80 ms color transition. Exclude infinite caret animations.
  function settled() {
    return document.fonts.ready.then(()=>new Promise(requestAnimationFrame)).then(()=>Promise.allSettled(
      document.querySelector('.titlebar').getAnimations({subtree:true})
        .filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished),
    )).then(()=>new Promise(requestAnimationFrame)).then(()=>true)
  }
  await c.evaluate(settled); await c.screenshot(path.join(screenshots,`release-dpi-${percent}-light.png`))
  await c.click('[aria-label="切换深色"]'); await c.wait(()=>document.documentElement.dataset.theme==='dark')
  await c.evaluate(settled); await c.screenshot(path.join(screenshots,`release-dpi-${percent}-dark.png`))
}
const dpiOnly=values['dpi-only']
await desktop(9254, async ({c,delay,proc})=>{
  await c.wait(()=>!!document.querySelector('.file-row'))
  if (!dpiOnly) {
    await c.wait(()=>!!document.querySelector('[data-tree-path$="large0.md"]')); await delay(500)
    times.full256=[]; for(let i=0;i<3;i++) times.full256.push(await query(c,true,'distinctive-hit',1))
    times.largeBytes=Buffer.byteLength(large(0)); times.largeLines=large(0).split('\n').length
    times.largeClickMs=[]; for(let i=0;i<3;i++) times.largeClickMs.push(await openLarge(c,i))
    times.frames=await c.evaluate(measureScroll); assert(times.frames.scroll>300 && times.frames.renderedLines<1000)
  }
  await checkDisplay(c,proc)
},{...fixture,...(dpiOnly?{raw:'# 显示缩放\n\n原生窗口中的中文与 English。\n\n## 正文\n\n检查标题、图标、细边框与行距。',session:{collapsedRoots:[]}}:{prepare:prepareDocuments})})
if (!dpiOnly) await desktop(9254,async({c,delay})=>{
  await delay(300); times.quick10000=[]; for(let i=0;i<5;i++) times.quick10000.push(await query(c,false,'qaindex',50))
},{...fixture,prepare:({notes})=>{
  const dir=path.join(notes,'library'); fs.mkdirSync(dir)
  for(let i=0;i<10000;i++) fs.writeFileSync(path.join(dir,`qaindex-${String(i).padStart(5,'0')}.md`),'# sample')
  return {collapsedRoots:[notes]}
}})
console.log(JSON.stringify(times)); console.log('Measured actual WebView2; compare to product targets separately.')
