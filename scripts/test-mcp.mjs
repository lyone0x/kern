// Protocol and bounded-output checks against the real desktop HTTP endpoint.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {desktop} from './test-support/desktop.mjs'
import {mcpClient} from './test-support/mcp-client.mjs'
await desktop(9253,async({dir,notes,note,c,delay})=>{
 const client=await mcpClient(dir)
 try {
  assert(client.init.capabilities.tools)
  const list=(await client.request('tools/list',{}).promise).result.tools
  assert.equal(list.length,13);assert(list.every(t=>t.inputSchema.additionalProperties===false))
  assert((await client.request('tools/call',{name:'not_a_tool',arguments:{}}).promise).error)
  const text='\ufeff# 长文\r\n'+ '中文多字节内容\r\n'.repeat(7000),file=path.join(notes,'long.md');fs.writeFileSync(file,text)
  let offset=0,assembled='',version
  do {const page=await client.tool('doc_read',{path:file,offset});assert(Buffer.byteLength(page.content)<=16384);version??=page.version;assert.equal(page.version,version);assembled+=page.content;offset=page.next_offset}while(offset!==undefined)
  assert.equal(assembled,text)
  for(let i=0;i<120;i++)fs.writeFileSync(path.join(notes,`page-${String(i).padStart(3,'0')}.md`),'# Page\nneedle\n')
  const found=[];offset=0
  do{const page=await client.tool('list_files',{offset});assert(page.items.length<=50);found.push(...page.items);offset=page.next_offset}while(offset!==undefined)
  assert.equal(new Set(found.map(f=>f.path)).size,123)
  assert.equal((await client.tool('search',{query:'page-'})).matches.length,50)
  await client.tool('doc_read',{path:note,root:dir},'INVALID_ARGUMENT')
  await client.tool('doc_create',{path:path.join(dir,'outside.md'),content:'no'},'OUT_OF_WORKSPACE')
  await c.send('Debugger.enable');await c.send('Debugger.pause')
  const fresh=path.join(notes,'cancel.md')
  try{
   const q=client.request('tools/call',{name:'doc_create',arguments:{path:fresh,content:'must not write'}})
   await delay(180);await client.send({method:'notifications/cancelled',params:{requestId:q.id,reason:'test'}})
   const r=await q.promise;assert(r.error||r.result?.isError)
  }finally{await c.send('Debugger.resume');await c.send('Debugger.disable')}
  assert(!fs.existsSync(fresh))
  await client.tool('doc_create',{path:fresh,content:'# Created\ntext\n'})
  const outline=await client.tool('doc_outline',{path:fresh}),args={path:fresh,section_id:outline.sections[0].section_id,op:'append',content:'next',expected_version:outline.version}
  const patch=await client.tool('doc_patch_section',args);await client.tool('doc_patch_section',args,'CONFLICT')
  await client.tool('doc_update_frontmatter',{path:fresh,expected_version:patch.version,set:{title:'HTTP'}})
  assert.equal((await client.tool('doc_outline',{path:fresh})).frontmatter.title,'HTTP')
  console.log('PASS MCP HTTP protocol: 13 tools, schema errors, UTF-8 long-read reconstruction, list/search pagination, scope/version protection, request cancellation and next write')
 }finally{await client.close()}
})
