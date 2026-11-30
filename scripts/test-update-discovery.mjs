import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as delayFor } from 'node:timers/promises'
import { clickControl } from './test-support/desktop-actions.mjs'
import { desktop } from './test-support/desktop.mjs'

const assets=fs.readdirSync('release')
const bundle={installed:assets.find(n=>n.endsWith('-setup.exe')),portable:assets.find(n=>n.endsWith('-portable.zip'))}
assert(bundle.portable,'Build an actual release ZIP before this test')
const executableDir=process.env.KERN_TEST_EXECUTABLE_DIR ?? fileURLToPath(new URL('../dist/',import.meta.url))
const info=spawnSync(path.join(executableDir,'kern-cli.exe'),['--version'],{encoding:'utf8',windowsHide:true})
assert.equal(info.status,0,info.stderr)
const current=JSON.parse(info.stdout).data.version
const [major,minor,patch]=current.split(/[.-]/).slice(0,3).map(Number)
assert([major,minor,patch].every(Number.isSafeInteger),'versioned executable required')
const newer=`${major}.${minor+1}.0`,older='0.0.0'
for(const kind of bundle.installed?['portable','installed']:['portable']){
 let scenario='current',checks=0,downloads=0,controlledStream
 const bytes=fs.readFileSync(path.join('release',bundle[kind])),digest='sha256:'+createHash('sha256').update(bytes).digest('hex')
 const name=`Kern-${newer}-windows-amd64-${kind==='installed'?'setup.exe':'portable.zip'}`
 const server=http.createServer((req,res)=>{
  if(req.url.endsWith('/releases/latest')){
   checks++
   if(scenario==='offline'){req.socket.destroy();return}
   if(scenario==='rate'){res.writeHead(429,{'Retry-After':'1'});res.end();return}
   const tag=scenario==='current'?`v${current}`:scenario==='older'?`v${older}`:scenario==='pre'?`v${newer}-rc.1`:`v${newer}`
   const asset={name,size:bytes.length,digest:scenario==='missing-digest'?'':digest,browser_download_url:`https://github.com/lyone0x/kern/releases/download/v${newer}/${name}`}
   if(scenario==='type')asset.name='../other.exe'
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({tag_name:tag,draft:scenario==='draft',prerelease:scenario==='pre',html_url:`https://github.com/lyone0x/kern/releases/tag/${tag}`,assets:[asset]}));return
  }
  downloads++
  if(scenario==='redirect'){res.writeHead(302,{Location:'https://example.invalid/payload.exe'});res.end();return}
  res.setHeader('Content-Type','application/octet-stream')
  if(scenario==='truncated'){res.end(bytes.subarray(0,512));return}
  const body=Buffer.from(bytes);if(scenario==='hash')body[body.length-1]^=1
  res.setHeader('Content-Length',body.length)
  if(scenario==='stepped'){
   let offset=0
   res.flushHeaders()
   controlledStream={
    async advance(percent){
     const end=Math.ceil(body.length*percent/100)
     await new Promise((resolve,reject)=>res.write(body.subarray(offset,end-1),e=>e?reject(e):resolve()))
     // A final byte after the backend's 100ms reporting interval publishes the exact checkpoint.
     await delayFor(250);res.write(body.subarray(end-1,end));offset=end
    },
    finish(){res.end(body.subarray(offset))},
   }
   res.on('close',()=>{controlledStream=undefined});return
  }
  if(scenario!=='slow'){res.end(body);return}
  let offset=0;const timer=setInterval(()=>{if(offset>=body.length){clearInterval(timer);res.end();return}res.write(body.subarray(offset,offset+=32768))},20)
  res.on('close',()=>clearInterval(timer))
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 try{
  await desktop(kind==='portable'?9272:9273,async({c,note,data,raw,button,delay,restart})=>{
   const about=async()=>{if(!await c.evaluate(()=>!!document.querySelector('.about-popover'))){await c.click('[data-popover-anchor="about"]');await c.wait(()=>!!document.querySelector('.about-popover'))}}
   const state=async status=>c.wait(value=>document.querySelector('[data-update-state]')?.dataset.updateState===value,status)
   const changed=async(before,status)=>c.wait(({before,status})=>Number(document.querySelector('[data-update-revision]')?.dataset.updateRevision)>before+(status==='downloading'?0:1)&&document.querySelector('[data-update-state]')?.dataset.updateState===status,{before,status})
   const revision=()=>c.evaluate(()=>Number(document.querySelector('[data-update-revision]').dataset.updateRevision))
   const check=async mode=>{scenario=mode;await about();const before=await revision();await button('检查更新','.about-popover');await changed(before,['current','pre','older','draft'].includes(mode)?'current':mode==='good'||mode==='slow'?'available':'error')}
   const download=async(mode,status)=>{scenario=mode;const before=await revision();await button(kind==='installed'?'下载安装包':'下载便携 ZIP','.about-popover');await changed(before,status)}
   await c.key('/','Slash',191,2);await c.wait(()=>!!document.querySelector('.source-editor .cm-content'))
   await c.evaluate(()=>document.querySelector('.source-editor .cm-content').focus());await c.key('End','End',35,2);await c.text('UPDATE_PRIVATE_DRAFT')
   const before=await c.evaluate(()=>({text:document.querySelector('.cm-content').textContent,focus:document.activeElement.className,offset:getSelection().anchorOffset}))
   for(let i=0;i<120&&checks===0;i++)await delay(50)
   assert.equal(checks,1,'background check did not run');await delay(150)
   assert.deepEqual(await c.evaluate(()=>({text:document.querySelector('.cm-content').textContent,focus:document.activeElement.className,offset:getSelection().anchorOffset})),before)
   assert.equal(downloads,0)
   await check('current');assert((await c.evaluate(()=>document.querySelector('.update-controls').textContent)).includes('已是最新稳定版'))
   await check('pre');await check('older');await check('draft')
   await check('offline');assert((await c.evaluate(()=>document.querySelector('.update-controls').textContent)).includes('无法连接'))
   await check('type');await check('missing-digest');await check('rate')
   assert.equal(downloads,0)
   await delay(1100);await check('good')
   await download('truncated','error');await download('hash','error');await download('redirect','error')
   assert(!fs.existsSync(path.join(data,'updates',name)))
   await check('good');await download('slow','downloading');await c.key('Escape','Escape',27)
   await c.click('.statusbar [aria-label="取消下载"]');await about();await state('cancelled')
   assert.deepEqual(fs.readdirSync(path.join(data,'updates')).filter(n=>n.endsWith('.part')),[])
   await c.key('Escape','Escape',27);await c.click('[aria-label="切换深色"]')
   const captureStatus=async suffix=>{
    if(kind!=='installed')return
    const clip=await c.evaluate(()=>{const r=document.querySelector('.status-details').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:2}})
    const shot=await c.send('Page.captureScreenshot',{format:'png',clip});fs.mkdirSync('frontend/test-results',{recursive:true});fs.writeFileSync(`frontend/test-results/update-status-${suffix}.png`,Buffer.from(shot.data,'base64'))
   }
   const beforeDownloads=downloads;scenario='stepped'
   await clickControl(c,{selector:'.statusbar [aria-label="下载新版本"]'})
   await c.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:8,y:8})
   for(let i=0;i<100&&!controlledStream;i++)await delay(50)
   assert(controlledStream,'status-bar action did not start the download');const transfer=controlledStream
   for(const percent of [12,38,67,93]){
    await transfer.advance(percent)
    await c.wait(value=>{const ring=document.querySelector('.statusbar [role=progressbar]');return ring?.getAttribute('aria-valuenow')===String(value)&&document.querySelector('.status-download')?.textContent.trim()===`${value}%`},percent)
    assert.equal(await c.evaluate(()=>document.querySelector('.statusbar [role=progressbar] circle:last-child').getAttribute('stroke-dashoffset')),String(100-percent))
    assert(!await c.evaluate(()=>!!document.querySelector('.statusbar [aria-label="重启并更新"]')))
    if(percent===38)await captureStatus('38-percent')
   }
   assert.equal(downloads,beforeDownloads+1);assert(!await c.evaluate(()=>!!document.querySelector('.about-popover')))
   transfer.finish();await c.wait(()=>!document.querySelector('.statusbar [role=progressbar]'))
   if(kind==='installed'){
    const readyButton='.statusbar [aria-label="重启并更新"]'
    assert.equal(await c.evaluate(s=>document.querySelector(s)?.textContent.trim(),readyButton),'重启','verified installer must offer restart in the status bar')
    assert(await c.evaluate(s=>!!document.querySelector(s+' svg'),readyButton));await captureStatus('restart')
    // This unregistered fixture can discover an installer but MUST NOT install it.
    // A real button click should enter guarded preparation, not About or an unconditional restart.
    await clickControl(c,{selector:readyButton});await c.wait(()=>document.querySelector('.toast')?.textContent.includes('请在已安装的 Kern 中更新'))
    assert(!await c.evaluate(()=>!!document.querySelector('.about-popover')))
   }else{
    assert(!await c.evaluate(()=>!!document.querySelector('.statusbar [aria-label="重启并更新"]')))
   }
   await c.click('[aria-label="切换浅色"]');await about();await state('ready')
   const saved=fs.readFileSync(path.join(data,'updates',name));assert.deepEqual(saved,bytes)
   assert.equal(fs.readFileSync(note,'utf8'),raw)
   assert((await c.evaluate(()=>document.querySelector('.source-editor').textContent)).includes('UPDATE_PRIVATE_DRAFT'))
   assert((await c.evaluate(()=>document.querySelector('.update-controls').textContent)).includes(kind==='installed'?'重启并更新':'保留 data'))
   await c.screenshot(path.resolve(`frontend/test-results/update11-${kind}-light.png`))
   await c.key('Escape','Escape',27);await c.click('[aria-label="切换深色"]')
   await c.send('Emulation.setDeviceMetricsOverride',{width:800,height:768,deviceScaleFactor:1,mobile:false});await about()
   assert.equal(await c.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.update-controls .popover-item')].every(n=>n.getBoundingClientRect().height===28)),true)
   await c.screenshot(path.resolve(`frontend/test-results/update11-${kind}-dark.png`))
   await check('good');await download('good','ready')
   const auto=await c.evaluate(()=>document.querySelector('.update-controls [aria-pressed]').getAttribute('aria-pressed'))
   if(auto==='true')await button('自动检查更新','.about-popover')
   await c.wait(()=>document.querySelector('.update-controls [aria-pressed]')?.getAttribute('aria-pressed')==='false')
   await c.key('Escape','Escape',27);await c.click('[aria-label="切换浅色"]')
   assert.equal(JSON.parse(fs.readFileSync(path.join(data,'config.json'),'utf8')).checkUpdates,false)
   const count=checks;c=await restart(undefined,{discard:true});await delay(3300);assert.equal(checks,count)
   await about();assert.equal(await c.evaluate(()=>document.querySelector('.update-controls [aria-pressed]').getAttribute('aria-pressed')),'false')
   await c.key('Escape','Escape',27)
   console.log(`PASS update ${kind}: real package bytes/SHA-256, stable/current/pre/offline/rate/invalid sources, download cancel/retry/progress, retained draft/focus, preferences restart, 800px themes`)
  },{raw:'# Updates\nOriginal\n',env:{KERN_TEST_UPDATE_ENDPOINT:`http://127.0.0.1:${server.address().port}`,KERN_TEST_UPDATE_KIND:kind},config:{checkUpdates:true}})
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
}
