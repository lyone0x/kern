import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import os from 'node:os'
import { desktop } from './test-support/desktop.mjs'
import { httpMcpClient } from './test-support/http-mcp-client.mjs'
import { clickControl } from './test-support/desktop-actions.mjs'

const reserve = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '0.0.0.0', () => resolve(server)) })
const occupied = await reserve(), port = occupied.address().port
await new Promise(resolve => occupied.close(resolve))
await desktop(9291, async ({c, data, note, back, button}) => {
  await clickControl(c,{selector:'[aria-controls="space-overview"]'}); await clickControl(c,{text:'Agent 接入'})
  await c.wait(() => document.querySelector('[aria-label="开启 MCP"]')?.disabled === false)
  const setPort = async value => {
    await c.evaluate(() => document.querySelector('#mcp-port').focus()); await c.key('a','KeyA',65,2); await c.text(String(value))
  }
  await setPort(port)
  await c.click('[aria-label="开启 MCP"]')
  await c.wait(() => !!document.querySelector('#mcp-url'))
  const config = () => JSON.parse(fs.readFileSync(path.join(data,'config.json'))).mcpHttp
  const initial = config(); assert(initial.enabled); assert.equal(initial.token.length,64); assert.equal(initial.port,port)
  // Capture the clipboard boundary without overwriting the user's clipboard.
  await c.evaluate(()=>{window.copiedMCP='';navigator.clipboard.writeText=async text=>{window.copiedMCP=text}})
  await clickControl(c,{text:'复制 MCP 配置'})
  const copied=JSON.parse(await c.evaluate(()=>window.copiedMCP)).mcpServers.kern
  assert.equal(copied.url,`http://127.0.0.1:${port}/mcp`);assert(copied.headers.Authorization===`Bearer ${initial.token}`,'copied credential must match configuration')
  await c.send('Emulation.setDeviceMetricsOverride',{width:800,height:768,deviceScaleFactor:1,mobile:false})
  assert(await c.evaluate(()=>{const r=document.querySelector('.mcp-settings').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}))
  fs.mkdirSync('frontend/test-results',{recursive:true})
  await c.screenshot(path.resolve('frontend/test-results/http-mcp-light.png'))
  await c.key('Escape','Escape',27)
  assert(await c.evaluate(()=>!!document.querySelector('#space-overview')),'Escape should dismiss only the connection popover')
  await clickControl(c,{selector:'[aria-label="切换深色"]'});await clickControl(c,{text:'Agent 接入'})
  await c.wait(()=>!!document.querySelector('#mcp-url'));await c.screenshot(path.resolve('frontend/test-results/http-mcp-dark.png'))
  const url = `http://127.0.0.1:${port}/mcp`
  const client = await httpMcpClient(url, initial.token)
  const tools = await client.request('tools/list',{}).promise; assert.equal(tools.result.tools.length,13)
  const workspace = await client.tool('workspace_info'); assert.equal(workspace.mode,'online'); assert.equal(workspace.allowedRoots.length,1)
  const nonlocal = Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)
  assert(nonlocal, 'Non-loopback Windows interface required')
  const remote = await httpMcpClient(`http://${nonlocal.address}:${port}/mcp`,initial.token)
  assert.deepEqual((await remote.tool('workspace_info')).allowedRoots,workspace.allowedRoots); await remote.close()
  const health = await fetch(`http://127.0.0.1:${port}/health`);assert.deepEqual(await health.json(),{status:'ok',app:'kern'})
  assert.equal((await fetch(url,{method:'POST'})).status,401)
  assert.equal((await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${initial.token}`,Origin:'https://evil.example'}})).status,403)
  await client.close()
  await button('重置 Token'); await c.wait(() => document.querySelector('.mcp-hint[role=status]')?.textContent.includes('旧 Token 已失效'))
  const reset=config();assert(reset.token !== initial.token, 'token should rotate')
  assert.equal((await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${initial.token}`}})).status,401)
  const fresh=await httpMcpClient(url,reset.token);await fresh.tool('workspace_info');await fresh.close()
  await c.click('[aria-label="开启 MCP"]');await c.wait(() => !document.querySelector('#mcp-url') && !document.querySelector('[aria-label="开启 MCP"]').disabled)
  await assert.rejects(fetch(url))
  const conflict=await reserve();await setPort(conflict.address().port);await c.click('[aria-label="开启 MCP"]')
  await c.wait(()=>!!document.querySelector('.mcp-error') && !document.querySelector('[aria-label="开启 MCP"]').disabled);assert(!(await c.evaluate(()=>document.querySelector('[aria-label="开启 MCP"]').checked)))
  await new Promise(resolve=>conflict.close(resolve));await setPort(port);await c.click('[aria-label="开启 MCP"]');await c.wait(()=>!!document.querySelector('#mcp-url')).catch(async e => { console.error(await c.evaluate(()=>({port:document.querySelector('#mcp-port')?.value,checked:document.querySelector('[aria-label="开启 MCP"]')?.checked, disabled:document.querySelector('[aria-label="开启 MCP"]')?.disabled,error:document.querySelector('.mcp-error')?.textContent})));throw e })
  assert.equal(config().token,reset.token)
  await c.key('Escape','Escape',27);if (await c.evaluate(()=>!!document.querySelector('[aria-label="返回当前空间"]'))) await c.click('[aria-label="返回当前空间"]')
  // A dirty human draft must become a proposal, never a disk overwrite.
  await c.evaluate(()=>document.querySelector('.ProseMirror').focus());await c.key('End','End',35,2);await c.text(' human-unsaved')
  await c.wait(()=>!!document.querySelector('.dirty-dot'))
  const agent=await httpMcpClient(url,reset.token)
  const outline=await agent.tool('doc_outline',{path:note});const before=fs.readFileSync(note,'utf8')
  const result=await agent.tool('doc_patch_section',{path:note,section_id:outline.sections[0].section_id,op:'replace_body',content:'agent proposal\n',expected_version:outline.version})
  assert.equal(result.status,'staged');assert.equal(fs.readFileSync(note,'utf8'),before)
  const other=await agent.tool('doc_outline',{path:back});const applied=await agent.tool('doc_patch_section',{path:back,section_id:other.sections[0].section_id,op:'replace_body',content:'HTTP applied\n',expected_version:other.version});assert.equal(applied.status,'applied')
  assert(fs.readFileSync(back,'utf8').includes('HTTP applied'))
  await agent.close()
  console.log('PASS HTTP desktop: UI enable/disable, 13 tools, loopback/non-loopback, token reset, port conflict, dirty staged / clean applied')
}, {config:{mcpHttp:{enabled:false,port:27182,token:""}}})
