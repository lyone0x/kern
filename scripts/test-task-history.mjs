import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { desktop } from './test-support/desktop.mjs'
import { mcpClient } from './test-support/mcp-client.mjs'

await desktop(9271,async({c,cli,dir,data,note,back,fresh,raw,button,restart,delay})=>{
 const client=await mcpClient(path.join(dir,'kern-cli.exe'))
 const overview=async()=>{await c.click('[aria-label="空间总览 (Ctrl+Shift+A)"]');await c.wait(()=>!!document.querySelector('#space-overview'))}
 const enter=async id=>{if(!await c.evaluate(()=>!!document.querySelector('#space-overview')))await overview();await c.click(`[data-space-card="${id}"]`);await c.wait(()=>!document.querySelector('#space-overview'))}
 const menu=async()=>{await c.click('[aria-label="任务写入控制"]');await c.wait(()=>!!document.querySelector('.popover [role="menuitem"]'))}
 const closeMenu=async()=>{await c.key('Escape','Escape',27);await c.wait(()=>!document.querySelector('.popover'))}
 const toggle=async(label,after)=>{await button(label,'.popover');await c.wait(text=>[...document.querySelectorAll('.popover [role="menuitem"]')].some(b=>b.textContent===text&&!b.disabled),after)}
 const source=async()=>{if(!await c.evaluate(()=>!!document.querySelector('.source-editor .cm-content'))){await c.key('/','Slash',191,2);await c.wait(()=>!!document.querySelector('.source-editor .cm-content'))}}
 const type=async text=>{await source();await c.evaluate(()=>document.querySelector('.source-editor .cm-content').focus());await c.key('End','End',35,2);await c.text(text)}
 const patch=async(task,text)=>{const read=await client.tool('doc_outline',{path:note,task_id:task.id});const value=await client.tool('doc_patch_section',{path:note,section_id:'sec:A#1',op:'replace',content:text,expected_version:read.version,task_id:task.id});assert.equal(value.status,'staged');await c.wait(id=>document.querySelector('[data-agent-review]')?.dataset.agentReview===id,value.activityId);return value}
 const saved=async()=>{await c.key('s','KeyS',83,2);await c.wait(()=>document.querySelector('.status-path [role="status"]')?.textContent==='已保存')}
 try{
  const done=cli(['task','create','--name','已完成笔记']),pending=await client.tool('task_create',{name:'等待审阅'}),paused=cli(['task','create','--name','暂停任务'])
  const created=await client.tool('doc_create',{path:fresh,content:'# Completed\ncompleted body',task_id:done.id})
  cli(['task','end','--task-id',done.id])
  await type('HUMAN_DRAFT');const suggestion=await patch(pending,'restored proposal')
  await enter(done.id);await menu();await button('归档任务','.popover');await c.wait(()=>!!document.querySelector('#space-overview'))
  assert.equal(await c.evaluate(id=>!!document.querySelector(`[data-space-card="${id}"]`),done.id),false)
  await button('任务历史','#space-overview');await c.wait(id=>!!document.querySelector(`[data-space-card="${id}"]`),done.id)
  await enter(done.id);await c.wait(()=>document.querySelector('.agent-snapshot')?.textContent.includes('completed body'))
  await enter(paused.id);await menu();await toggle('暂停此任务写入','恢复此任务写入');await toggle('暂停全部写入','恢复全部写入');await closeMenu();await enter('editor')
  const unchanged=fs.readFileSync(note)
  c=await restart(async()=>{
    cli(['doc','create','--path',path.join(dir,'Notes/offline-paused.md')],'AGENT_PAUSED')
    await client.tool('doc_create',{path:path.join(dir,'Notes/offline-paused.md'),content:'blocked',task_id:paused.id},'AGENT_PAUSED')
    assert.equal(cli(['workspace','info']).mode,'offline')
  },{discard:true})
  assert.equal(await c.evaluate(()=>!!document.querySelector('[aria-label="文档编辑区"]:not(.pane-hidden)')),true)
  await c.wait(id=>document.querySelector('[data-agent-review]')?.dataset.agentReview===id,suggestion.activityId)
  assert.deepEqual(fs.readFileSync(note),unchanged)
  cli(['doc','create','--path',path.join(dir,'Notes/paused.md')],'AGENT_PAUSED')
  await overview();assert.equal(await c.evaluate(id=>!!document.querySelector(`[data-space-card="${id}"]`),done.id),false)
  await button('任务历史','#space-overview');await enter(done.id);await c.wait(()=>document.querySelector('.agent-snapshot')?.textContent.includes('completed body'))
  await enter(paused.id);await menu();await toggle('恢复全部写入','暂停全部写入');await closeMenu()
  await client.tool('doc_read',{path:back,task_id:paused.id})
  await client.tool('doc_create',{path:path.join(dir,'Notes/paused.md'),content:'blocked',task_id:paused.id},'TASK_PAUSED')
  await enter(pending.id);await c.wait(()=>document.querySelector('.agent-snapshot')?.textContent.includes('restored proposal'))
  await c.screenshot(path.resolve('frontend/test-results/history10-restored.png'))
  await enter('editor');await button('接受','[data-agent-review]');await c.wait(()=>!document.querySelector('[data-agent-review]'))
  assert.deepEqual(fs.readFileSync(note),unchanged)
  // Kill only the owned fixture after accepting into an unsaved draft.
  c=await restart(undefined,{crash:true})
  await c.wait(id=>document.querySelector('[data-agent-review]')?.dataset.agentReview===id,suggestion.activityId)
  assert((await c.evaluate(()=>document.querySelector('[data-agent-review]').textContent)).includes('建议已恢复'))
  assert.deepEqual(fs.readFileSync(note),unchanged)
  await button('接受','[data-agent-review]');await c.wait(()=>!document.querySelector('[data-agent-review]'));await saved()
  assert(fs.readFileSync(note,'utf8').includes('restored proposal'))
  c=await restart();await delay(150);assert.equal(await c.evaluate(()=>!!document.querySelector('[data-agent-review]')),false)
  console.log('PASS normal restart restores archive, pauses and proposal; accepted unsaved proposal survives owned crash; explicit save retires recovery')

  const corrupt=await client.tool('task_create',{name:'损坏恢复'})
  await type('LOCAL');const corrupted=await patch(corrupt,'corruption proposal')
  const payload=path.join(data,'agent/proposals',corrupted.activityId+'.json'),original=fs.readFileSync(payload)
  c=await restart(()=>fs.writeFileSync(payload,'broken'),{discard:true})
  await c.wait(()=>document.querySelector('[data-agent-review]')?.textContent.includes('不可读'))
  assert.equal(await c.evaluate(()=>[...document.querySelectorAll('[data-agent-review] button')].find(b=>b.textContent==='接受').disabled),true)
  assert.equal(fs.readFileSync(payload,'utf8'),'broken')
  fs.writeFileSync(payload,original);await button('重试恢复','[data-agent-review]');await c.wait(()=>[...document.querySelectorAll('[data-agent-review] button')].some(b=>b.textContent==='接受'&&!b.disabled))
  await button('保留当前','[data-agent-review]');await c.wait(()=>!document.querySelector('[data-agent-review]'))
  const manifest=path.join(data,'agent/session.json'),backup=fs.readFileSync(manifest)
  c=await restart(()=>fs.writeFileSync(manifest,'broken'))
  await c.wait(()=>!!document.querySelector('[data-agent-recovery]'))
  cli(['doc','create','--path',path.join(dir,'Notes/no.md')],'TASK_STATE_FAILED')
  assert.equal(fs.readFileSync(manifest,'utf8'),'broken')
  fs.writeFileSync(manifest,backup);await button('重试恢复','[data-agent-recovery]');await c.wait(()=>!document.querySelector('[data-agent-recovery]'))
  console.log('PASS corrupt proposal/manifest remain intact, editor stays usable, writes fail closed and explicit repair/retry works')

  const conflict=await client.tool('task_create',{name:'旧版本审阅'})
  await type('DRAFT');const old=await patch(conflict,'stale proposal')
  c=await restart(()=>fs.writeFileSync(note,'# A\nexternal newer\n# B\nkept\n'),{discard:true})
  await c.wait(id=>document.querySelector('[data-agent-review]')?.dataset.agentReview===id,old.activityId)
  await button('接受','[data-agent-review]');await c.wait(()=>document.querySelector('[data-agent-review]')?.textContent.includes('磁盘版本'))
  assert.equal(fs.readFileSync(note,'utf8'),'# A\nexternal newer\n# B\nkept\n')
  await button('保留当前','[data-agent-review]');await c.wait(()=>!document.querySelector('[data-agent-review]'))
  // Missing historical bytes are never replaced by a different current version.
  fs.writeFileSync(fresh,'# Changed\ncurrent version')
  await overview();await button('任务历史','#space-overview');await enter(done.id)
  await c.wait(()=>document.querySelector('[aria-label="Agent 查看区"] [role="alert"]')?.textContent.includes('未留存'))
  await c.click('[aria-label="切换深色"]');await c.send('Emulation.setDeviceMetricsOverride',{width:800,height:768,deviceScaleFactor:1,mobile:false})
  await overview();await button('任务历史','#space-overview');assert.equal(await c.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await c.screenshot(path.resolve('frontend/test-results/history10-narrow-dark.png'));await enter('editor')
  assert(fs.existsSync(fresh));assert(created.activityId)
  console.log('PASS restored proposal rechecks original disk baseline, expired history reports unavailability, archive never deletes notes; 800px dark history')
  const interrupted=await client.tool('task_create',{name:'中断调用'})
  const binding=fs.readFileSync('frontend/bindings/github.com/lyone0x/kern/internal/service/agentservice.ts','utf8')
  const probeID=Number(binding.match(/function AnswerProbe[^]*?ByID\((\d+)/)[1])
  await c.evaluate(id=>{const original=window.fetch;window.historyHeld=[];window.fetch=async(...args)=>{if(String(args[0]).includes('wails/runtime')&&JSON.parse(args[1]?.body||'{}').args?.methodID===id)await new Promise(resolve=>window.historyHeld.push(resolve));return original(...args)}},probeID)
  const absent=path.join(dir,'Notes/interrupted.md')
  const request=client.request('tools/call',{name:'doc_create',arguments:{path:absent,content:'must not replay',task_id:interrupted.id}})
  await c.wait(()=>window.historyHeld.length>0)
  c=await restart(undefined,{crash:true});const stopped=await request.promise;assert(stopped.error||stopped.result?.isError)
  assert(!fs.existsSync(absent))
  await enter(interrupted.id);await c.wait(()=>document.querySelector('[data-task-status]')?.textContent==='已中断')
  assert.equal(await c.evaluate(()=>!!document.querySelector('.space-entry.is-running')),false)
  await client.tool('doc_read',{path:back,task_id:interrupted.id});await c.wait(()=>document.querySelector('[data-task-status]')?.textContent==='等待下一步')
  assert(!fs.existsSync(absent));await enter('editor')
  console.log('PASS killed in-flight write restores interrupted status without replay; explicit ID reuse resumes')
 }finally{await client.close()}
},{raw:'# A\noriginal\n\n# B\nlast\n'})
