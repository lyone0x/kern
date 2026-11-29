// Windows release smoke test. Run after make build; touches only a fresh temp directory.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kern-cli-smoke-'))
try {
 const notes=path.join(root,'Notes'), sub=path.join(notes,'设计'), data=path.join(root,'appdata','Kern'), exe=path.join(root,'kern-cli.exe')
 fs.copyFileSync(path.join(process.env.KERN_TEST_EXECUTABLE_DIR ?? fileURLToPath(new URL('../dist/', import.meta.url)), 'kern-cli.exe'),exe)
 fs.mkdirSync(sub,{recursive:true});fs.mkdirSync(data,{recursive:true});fs.writeFileSync(path.join(data,'config.json'),JSON.stringify({roots:[notes]}))
 const env={...process.env,APPDATA:path.dirname(data)}
 const call=(args,code)=>{const r=spawnSync(exe,['cli',...args,'--json'],{env,encoding:'utf8',timeout:10000});assert.equal(r.status,code?2:0,r.stdout+r.stderr);const value=JSON.parse(r.stdout);if(code){assert.equal(value.error.code,code);return}assert(value.ok);return value.data}
 const f=path.join(sub,'计划.md'),raw='\uFEFF---\r\ntitle: old\r\nkeep: [A, B] # 不动\r\n---\r\n# 设计\r\n旧正文\r\n## 子节\r\n围栏示例\r\n```md\r\n# 示例不是标题\r\n```\r\n# 邻章\n尾行'
 const bytes=()=>fs.readFileSync(f,'utf8'),sha=s=>'sha256:'+createHash('sha256').update(s).digest('hex')
 const info=call(['workspace','info']);assert.equal(info.mode,'offline','Close the running Kern desktop before this offline smoke test.');assert.deepEqual(info.allowedRoots,[notes]);const created=call(['doc','create','--path',f,'--content',raw]);assert.equal(created.version,sha(raw));call(['doc','create','--path',f],'ALREADY_EXISTS')
 assert.deepEqual(call(['files','list','--root',notes,'--depth','1']),[]);assert.equal(call(['files','list','--root',notes,'--subdir','设计'])[0].path,f)
 assert.equal(call(['search','--mode','filename','--query','计划'])[0].path,f);assert.equal(call(['search','--mode','content','--query','示例不是标题']).matches[0].lineNumber,10)
 const sections=call(['doc','outline','--path',f]).sections;assert.deepEqual(sections.map(x=>x.title),['设计','子节','邻章']);const patch=['doc','patch','--path',f,'--section-id',sections[0].section_id,'--op','replace','--content','更新正文','--expected-version',created.version];const edit=call(patch);const updated=raw.replace('旧正文','更新正文');assert.equal(bytes(),updated);call(patch,'CONFLICT');assert.equal(bytes(),updated)
 const meta=call(['doc','frontmatter','--path',f,'--expected-version',edit.version,'--set','{"title":"新标题","done":true}']);assert.equal(meta.version,sha(bytes()));assert(bytes().endsWith(updated.slice(updated.indexOf('# 设计'))));assert(bytes().includes('keep: [A, B] # 不动\r\n'));assert.equal(call(['doc','outline','--path',f]).frontmatter.title,'新标题');const outside=path.join(root,'不允许.md');call(['doc','create','--path',outside],'OUT_OF_WORKSPACE');assert(!fs.existsSync(outside))
 const history=fs.readFileSync(path.join(data,'agent/history.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.deepEqual(history.map(x=>x.status),['applied','failed','applied','failed','applied','failed']);assert.deepEqual(history.filter(x=>x.status==='failed').map(x=>x.errorCode),['ALREADY_EXISTS','CONFLICT','OUT_OF_WORKSPACE']);assert.equal(fs.readFileSync(path.join(data,'agent/snapshots',edit.activityId+'.bin'),'utf8'),raw);assert.equal(fs.readFileSync(path.join(data,'agent/snapshots',meta.activityId+'.bin'),'utf8'),updated);assert.deepEqual(fs.readdirSync(sub),['计划.md']);console.log('PASS: compiled CLI, scoped list/search, create, versioned section + YAML edits, original bytes, snapshots/audit, conflicts and scope rejection')
} finally {fs.rmSync(root,{recursive:true,force:true})}
