// Real Stdio, no SDK mocking. The same MCP process follows desktop startup/shutdown.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { desktop } from './test-support/desktop.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kern-mcp-test-'))
const exe = path.join(tmp, 'kern-cli.exe'), root = path.join(tmp, 'Notes'), data = path.join(tmp, 'data')
fs.copyFileSync(path.join(process.env.KERN_TEST_EXECUTABLE_DIR ?? fileURLToPath(new URL('../dist/', import.meta.url)), 'kern-cli.exe'), exe)
fs.mkdirSync(root); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({roots:[root]}))
const child = spawn(exe, ['mcp'], {cwd:tmp, windowsHide:true, stdio:'pipe'}), exited = once(child,'close')
let serial = 0, stderr = ''; const pending = new Map()
child.stderr.on('data', chunk=>{stderr+=chunk})
// Every stdout line, including initialization and shutdown, must be a protocol frame.
createInterface({input:child.stdout, crlfDelay:Infinity}).on('line', line=>{
  const message = JSON.parse(line); assert.equal(message.jsonrpc,'2.0',line)
  if (message.id === undefined) { assert(message.method); return }
  const complete = pending.get(message.id); assert(complete,'no request for '+line); pending.delete(message.id); complete(message)
})
const send = msg=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n')
function request(method,params) {
  const id = ++serial
  const promise = new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('MCP timed out: '+method+' '+stderr)),19000); pending.set(id,m=>{clearTimeout(timer);resolve(m)})})
  send({id,method,params}); return {id,promise}
}
async function tool(name, args={}, error) {
  const msg=await request('tools/call',{name,arguments:args}).promise; assert(!msg.error,JSON.stringify(msg));const r=msg.result
  const envelope=JSON.parse(r.content[0].text); assert.deepEqual(r.structuredContent,envelope)
  assert.equal(envelope.ok,!error,JSON.stringify(envelope)); assert.equal(!!r.isError,!!error)
  if(error) {assert.equal(envelope.error.code,error);return envelope.error} return envelope.data
}
let passed = false
try {
  const {result:init}=await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'kern-e2e',version:'1'}}).promise
  assert.equal(init.protocolVersion,'2025-11-25');assert(init.capabilities.tools)
  for(const term of ['workspace_info','allowedRoots','expected_version','staged','cancellation cannot undo'])assert(init.instructions.includes(term),'Missing MCP guidance: '+term)
  const {execFileSync}=await import('node:child_process')
  assert.equal(init.serverInfo.version,JSON.parse(execFileSync(exe,['--version'],{encoding:'utf8',windowsHide:true})).data.version)
  send({method:'notifications/initialized'})
  const {result:list}=await request('tools/list',{}).promise
  assert.deepEqual(list.tools.map(t=>t.name).sort(), ['doc_create','doc_open_in_ui','doc_outline','doc_patch_section','doc_read','doc_update_frontmatter','list_files','search','task_create','task_end','task_list','task_rename','workspace_info'])
  assert(list.tools.every(t=>t.inputSchema.additionalProperties===false));const bad=await request('tools/call',{name:'not_a_tool',arguments:{}}).promise;assert(bad.error)
  const info=await tool('workspace_info');assert.equal(info.mode,'offline','Close existing desktop before this test');assert.deepEqual(info.allowedRoots,[root]);const note=path.join(root,'文 档.md')
  const raw='\uFEFF# A\r\nfirst\r\n## Child\r\n留在原处\r\n';await tool('doc_create',{path:note,content:raw});assert.equal(fs.readFileSync(note,'utf8'),raw)
  const outline=await tool('doc_outline',{path:note}), section=outline.sections[0].section_id
  assert.equal((await tool('doc_read',{path:note,line_start:2,line_end:2})).content,'first\r\n');assert.equal((await tool('list_files'))[0].path,note);assert.equal((await tool('search',{query:'留在原处',mode:'content'})).matches[0].lineNumber,4)
  const args={path:note,section_id:section,op:'replace',content:'--not-a-flag',expected_version:outline.version}
  const patch=await tool('doc_patch_section',args);await tool('doc_patch_section',args,'CONFLICT');assert.equal(fs.readFileSync(note,'utf8'),raw.replace('first','--not-a-flag'))
  await tool('doc_update_frontmatter',{path:note,expected_version:patch.version,set:{title:'MCP'}});assert.equal((await tool('doc_outline',{path:note})).frontmatter.title,'MCP');assert.equal(fs.readFileSync(path.join(data,'agent','snapshots',patch.activityId+'.bin'),'utf8'),raw)
  await tool('doc_read',{path:note,root:tmp},'INVALID_ARGUMENT');await tool('doc_open_in_ui',{path:note},'GUI_REQUIRED');await tool('doc_create',{path:path.join(tmp,'outside.md'),content:'no'},'OUT_OF_WORKSPACE');assert(!fs.existsSync(path.join(tmp,'outside.md')))
  console.log('PASS MCP offline: initialize, 13 declared tools, schema and protocol errors, real scoped read/search/patch/YAML, bytes, version and audit')
  if(!process.argv.includes('--offline-only')) {
    await desktop(9253,async({c,notes,note:human,fresh,raw:disk,button,delay})=>{
      const online=await tool('workspace_info');assert.equal(online.mode,'online');assert.deepEqual(online.allowedRoots,[notes]);await tool('doc_read',{path:note},'OUT_OF_WORKSPACE')
      await c.key('/','Slash',191,2);await c.wait(()=>!!document.querySelector('.source-editor .cm-content'))
      await c.evaluate(()=>document.querySelector('.cm-content').focus());await c.key('End','End',35,2);await c.text('PRIVATE_DRAFT');await c.wait(()=>!!document.querySelector('.dirty-dot'))
      const read=await tool('doc_read',{path:human});assert.equal(read.content,disk);const proposal=await tool('doc_patch_section',{path:human,section_id:'sec:A#1',op:'replace',content:'from MCP',expected_version:read.version});assert.equal(proposal.status,'staged');await c.wait(()=>!!document.querySelector('[data-agent-review]'));assert.equal(fs.readFileSync(human,'utf8'),disk)
      await tool('doc_open_in_ui',{path:human});await c.click('[data-popover-anchor="settings"]');await button('暂停全部写入');await c.wait(()=>document.querySelector('.popover')?.textContent.includes('恢复全部写入'));await tool('doc_create',{path:fresh,content:'no'},'AGENT_PAUSED');assert(!fs.existsSync(fresh));await button('恢复全部写入');await c.wait(()=>document.querySelector('.popover')?.textContent.includes('暂停全部写入'));await c.key('Escape','Escape',27)
      // A paused JS thread cannot grant a write probe. Resume only after cancellation.
      await c.send('Debugger.enable');await c.send('Debugger.pause');try{const q=request('tools/call',{name:'doc_create',arguments:{path:fresh,content:'must not commit'}});await delay(180);send({method:'notifications/cancelled',params:{requestId:q.id,reason:'stop'}});const r=await q.promise;assert(r.error||r.result?.isError,JSON.stringify(r))}finally{await c.send('Debugger.resume');await c.send('Debugger.disable')};await delay(160);assert(!fs.existsSync(fresh));await tool('doc_create',{path:fresh,content:'# committed after cancellation'});assert.equal(fs.readFileSync(fresh,'utf8'),'# committed after cancellation')
    });assert.equal((await tool('workspace_info')).mode,'offline');console.log('PASS MCP online: one stdio session across desktop startup/exit, desktop scope, private draft staging, pause/resume, cancel pending write and next successful call')
  }
  child.stdin.end();const [code]=await exited;assert.equal(code,0,stderr);assert.equal(pending.size,0);passed=true
} finally {if(child.exitCode===null){child.kill();await exited}if(passed)await fs.promises.rm(tmp,{force:true,recursive:true,maxRetries:10,retryDelay:100});else console.error('MCP fixture:',tmp,stderr)}
