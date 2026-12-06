// Exercise the public read/write contract against an owned desktop and HTTP MCP.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {desktop} from './test-support/desktop.mjs'
import {mcpClient} from './test-support/mcp-client.mjs'

const raw='\ufeff---\r\ntitle: Gin\r\n---\r\n# Gin\r\n## 1. 快速入门与心智模型\r\n正文\r\n### 示例\r\n```go\r\nr.GET("/", handler)\r\n```\r\n## 2. 路由\r\n保持原样\r\n'
await desktop(9294,async({dir,notes,note,c,button})=>{
 const client=await mcpClient(dir)
 try {
  const tools=(await client.request('tools/list',{}).promise).result.tools
  assert.equal(tools.length,13)
  const patchTool=tools.find(t=>t.name==='doc_patch_section')
  assert(patchTool.inputSchema.properties.op.enum.includes('rename'))
  assert(patchTool.inputSchema.properties.op.enum.includes('replace_body'))
  assert(patchTool.description.includes('whole heading+descendants'))
  const file=path.join(notes,'Gin-contract.md');fs.writeFileSync(file,raw)
  const outline=await client.tool('doc_outline',{path:file})
  const old=outline.sections.find(s=>s.title==='1. 快速入门与心智模型')
  const selected=await client.tool('doc_read',{path:file,section_id:old.section_id})
  assert(selected.selection_complete);assert.equal(selected.truncated,false)
  assert.equal(selected.line_start,5);assert.equal(selected.line_end,10);assert.equal(selected.total_lines,12)
  assert.equal(selected.section.section_id,old.section_id)
  const patchArgs={path:file,section_id:old.section_id,op:'replace',expected_version:selected.version}
  const noChange=await client.tool('doc_patch_section',{...patchArgs,content:selected.content})
  assert.equal(noChange.changed,false);assert.equal(noChange.version,selected.version);assert.equal(fs.readFileSync(file,'utf8'),raw)
  const edited=selected.content.replace('快速入门与心智模型','快速入门')
  const changed=await client.tool('doc_patch_section',{...patchArgs,content:edited})
  assert.equal(changed.status,'applied');assert.equal(changed.section.section_id,'sec:Gin/1. 快速入门#1')
  assert.equal(fs.readFileSync(file,'utf8'),raw.replace('快速入门与心智模型','快速入门'))
  await client.tool('doc_patch_section',{...patchArgs,content:edited},'CONFLICT')
  const renamed=await client.tool('doc_patch_section',{path:file,section_id:changed.section.section_id,op:'rename',content:'入门',expected_version:changed.version})
  assert.equal(fs.readFileSync(file,'utf8'),raw.replace('1. 快速入门与心智模型','入门'))
  assert.equal(renamed.section.section_id,'sec:Gin/入门#1')
  const child=await client.tool('doc_read',{path:file,section_id:'sec:Gin/入门/示例#1'})
  assert(child.content.includes('r.GET("/", handler)'));assert.equal(child.version,renamed.version)
  const body=await client.tool('doc_patch_section',{path:file,section_id:renamed.section.section_id,op:'replace_body',content:'新的直属正文\r\n',expected_version:renamed.version})
  assert.equal(fs.readFileSync(file,'utf8'),raw.replace('1. 快速入门与心智模型','入门').replace('正文\r\n','新的直属正文\r\n'))
  for(const content of ['body-only payload','## New\n```go\nunclosed']) {
   await client.tool('doc_patch_section',{path:file,section_id:body.section.section_id,op:'replace',content,expected_version:body.version},'INVALID_ARGUMENT')
  }
  assert.equal((await client.tool('doc_outline',{path:file})).version,body.version)
  assert.equal((await client.tool('doc_read',{path:file,line_start:11})).content,'## 2. 路由\r\n保持原样\r\n')
  assert.equal((await client.tool('doc_read',{path:file,line_end:3})).content,'\ufeff---\r\ntitle: Gin\r\n---\r\n')
  const clamped=await client.tool('doc_read',{path:file,line_start:11,line_end:999999})
  assert.equal(clamped.line_end,12);assert.equal(clamped.total_lines,12)
  for(const range of [{line_start:0},{line_start:999999},{line_start:3,line_end:1}]){
   const err=await client.tool('doc_read',{path:file,...range},'INVALID_RANGE');assert.equal(err.detail.total_lines,12)
  }
  await client.tool('doc_read',{path:file,section_id:body.section.section_id,line_end:3},'INVALID_RANGE')
  const long=path.join(notes,'long-subtree.md'),longText='# Long\r\n'+('中文正文\r\n'.repeat(9000))+'## Child\r\nkeep\r\n'
  fs.writeFileSync(long,longText)
  let offset=0,assembled='',version
  do {
   const page=await client.tool('doc_read',{path:long,section_id:'sec:Long#1',offset})
   version??=page.version;assert.equal(page.version,version)
   assert.equal(page.selection_complete,false);assert.equal(page.line_start,1);assert.equal(page.line_end,9003)
   assert(page.page_line_start>=1&&page.page_line_end<=9003)
   assembled+=page.content;offset=page.next_offset
  }while(offset!==undefined)
  assert.equal(assembled,longText)
  const noop=await client.tool('doc_patch_section',{path:long,section_id:'sec:Long#1',op:'replace',content:assembled,expected_version:version})
  assert.equal(noop.changed,false)
  // New operations must traverse the existing draft-protection lane.
  await c.evaluate(()=>document.querySelector('.ProseMirror').focus());await c.key('End','End',35,2);await c.text(' private-draft')
  await c.wait(()=>!!document.querySelector('[role=tab][aria-selected=true] .dirty-dot'))
  const dirty=await client.tool('doc_read',{path:note,section_id:old.section_id})
  for(const op of ['rename','replace']) {
   const content=op==='rename'?'标题建议':dirty.content.replace('快速入门与心智模型','标题建议')
   const proposal=await client.tool('doc_patch_section',{path:note,section_id:old.section_id,op,content,expected_version:dirty.version})
   assert.equal(proposal.status,'staged');assert.equal(proposal.version,dirty.version);assert(proposal.proposed_section);assert.equal(proposal.section,undefined)
   assert.equal(fs.readFileSync(note,'utf8'),raw)
   await c.wait(id=>document.querySelector('[data-agent-review]')?.dataset.agentReview===id,proposal.activityId)
   assert((await c.evaluate(()=>document.querySelector('.ProseMirror').textContent)).includes('private-draft'))
   await button('保留当前','[data-agent-review]');await c.wait(()=>!document.querySelector('[data-agent-review]'))
  }
  console.log('PASS MCP section contract: full-section roundtrip/replace, title-only rename, body compatibility, fresh IDs/versions, clamped lines, paged metadata, stale rejection and dirty proposals without disk writes')
 }finally{await client.close()}
},{raw})
