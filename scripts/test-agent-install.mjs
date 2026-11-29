// Only writes isolated fixtures; never installs into a personal agent or changes MCP settings.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync, spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"kern-agent-用户's "))
const bundle=path.join(tmp,'Kern app'),skills=path.join(tmp,'agent skills'),repo=process.cwd()
fs.mkdirSync(bundle)
fs.copyFileSync(path.resolve('dist/kern-cli.exe'),path.join(bundle,'kern-cli.exe'))
function copyTree(from,to){fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})){const a=path.join(from,item.name),b=path.join(to,item.name);if(item.isDirectory())copyTree(a,b);else fs.copyFileSync(a,b)}}
for(const dir of ['skills','integrations'])copyTree(path.join(repo,dir),path.join(bundle,dir))
const exe=path.join(bundle,'kern-cli.exe'),script=path.join(bundle,'integrations/install-agent.ps1'),target=path.join(skills,'kern')
function ps(args,code=0,env={}){const r=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass',...args],{encoding:'utf8',windowsHide:true,timeout:25000,env:{...process.env,...env}});assert.equal(r.status,code,r.stdout+'\n'+r.stderr+'\n'+r.error);return r.stdout}
const install=(extra=[],code=0)=>ps(['-File',script,'-SkillsDir',skills,...extra],code)
const original=fs.readFileSync('skills/kern/SKILL.md','utf8')
let passed=false
try {
  assert.match(original,/^---\nname: kern\ndescription: /)
  assert(!/[^\x00-\x7F]/.test(original.replace(/[–—]/g,'')),'Agent instructions should be English')
  assert(!fs.readFileSync('skills/kern/SKILL.zn.md','utf8').startsWith('---'),'Translation must not register another skill')
  // Test the shipped, offline entry exactly as a user runs it: no CliPath or SourceRoot.
  install(['-Agent','codex'])
  assert.equal(fs.readFileSync(path.join(target,'SKILL.md'),'utf8'),original)
  const location=JSON.parse(fs.readFileSync(path.join(target,'references/kern-location.json')))
  assert.equal(location.executable,exe);assert.equal(location.source,'local-bundle');assert.deepEqual(location.mcp,{command:exe,args:['mcp']})
  const before=fs.statSync(path.join(target,'SKILL.md')).mtimeMs
  install(['-Agent','codex']);assert.equal(fs.statSync(path.join(target,'SKILL.md')).mtimeMs,before,'Identical install must be a no-op')
  assert.deepEqual(fs.readdirSync(skills),['kern'])
  for(const agent of ['claude','pi','custom']){const dir=path.join(tmp,agent);ps(['-File',script,'-Agent',agent,'-SkillsDir',dir,'-CliPath',exe]);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'kern/references/kern-location.json'))).executable,exe)}
  const project=path.join(tmp,'project skills'),processDir=path.join(tmp,'process cwd');fs.mkdirSync(project);fs.mkdirSync(processDir)
  ps(['-Command','[Environment]::CurrentDirectory=$env:KERN_QA_CWD; Set-Location -LiteralPath $env:KERN_QA_PROJECT; & $env:KERN_QA_INSTALL -Agent custom -SkillsDir .agents/skills'],0,{KERN_QA_CWD:processDir,KERN_QA_PROJECT:project,KERN_QA_INSTALL:script})
  assert(fs.existsSync(path.join(project,'.agents/skills/kern/SKILL.md')));assert(!fs.existsSync(path.join(processDir,'.agents')))
  fs.writeFileSync(path.join(target,'SKILL.md'),original+'\nPersonal edit\n');fs.writeFileSync(path.join(target,'personal.txt'),'preserve me')
  install([],1);assert(fs.readFileSync(path.join(target,'SKILL.md'),'utf8').endsWith('Personal edit\n'));assert.deepEqual(fs.readdirSync(skills),['kern'])
  install(['-Force']);assert.equal(fs.readFileSync(path.join(target,'personal.txt'),'utf8'),'preserve me');assert.equal(fs.readFileSync(path.join(target,'SKILL.md'),'utf8'),original)
  const zip=fs.readdirSync(skills).find(n=>n.endsWith('.zip'));assert(zip)
  const backup=path.join(tmp,'backup');ps(['-Command','Expand-Archive -LiteralPath $env:KERN_QA_ZIP -DestinationPath $env:KERN_QA_BACKUP'],0,{KERN_QA_ZIP:path.join(skills,zip),KERN_QA_BACKUP:backup})
  assert(fs.readFileSync(path.join(backup,'SKILL.md'),'utf8').endsWith('Personal edit\n'))
  install(['-CliPath',path.join(bundle,'missing.exe')],1)
  install(['-Ref','../bad'],1)
  const bad=path.join(tmp,'bad source');fs.mkdirSync(path.join(bad,'skills/kern'),{recursive:true});fs.writeFileSync(path.join(bad,'skills/kern/SKILL.md'),'<!DOCTYPE html>'+'.'.repeat(150))
  install(['-SourceRoot',bad,'-Force'],1);assert.equal(fs.readFileSync(path.join(target,'SKILL.md'),'utf8'),original)
  // Symlink/junction updates must not write through to an unrelated directory.
  const junction=path.join(target,'redirect'),outside=path.join(tmp,'untouched');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'sentinel'),'keep')
  fs.symlinkSync(outside,junction,'junction');try{install(['-Force'],1);assert.equal(fs.readFileSync(path.join(outside,'sentinel'),'utf8'),'keep')}finally{fs.unlinkSync(junction)}
  const absent=path.join(tmp,'no skill written')
  const config=JSON.parse(install(['-Agent','custom','-PrintMcpConfig']))
  assert.deepEqual(config,{mcpServers:{kern:{command:exe,args:['mcp']}}})
  const toml=ps(['-File',script,'-SkillsDir',absent,'-Agent','codex','-PrintMcpConfig'])
  assert.match(toml,/\[mcp_servers\.kern\]/);assert.equal(JSON.parse(toml.match(/^command = (.+)$/m)[1]),exe);assert(!fs.existsSync(absent))
  // Standalone-download path: fixture the HTTP response, retaining the exact URL and UTF-8 decoding.
  const remote=path.join(tmp,'downloaded');fs.mkdirSync(remote);const downloaded=path.join(remote,'install.ps1');fs.copyFileSync(script,downloaded)
  const harness=path.join(remote,'harness.ps1');fs.writeFileSync(harness,`
$ErrorActionPreference='Stop'
function Invoke-WebRequest {
  param([switch]$UseBasicParsing,[string]$Uri,[int]$TimeoutSec)
  if ($Uri -notmatch '^https://raw\\.githubusercontent\\.com/lyone0x/kern/v0\\.1\\.0/skills/kern/(SKILL\\.md|SKILL\\.zn\\.md)$') {throw 'Unexpected download URL'}
  if ($env:KERN_QA_FAIL -eq '1' -and $Uri.EndsWith('SKILL.zn.md')) {throw 'Network failed before installation'}
  $name=([uri]$Uri).Segments[-1]
  $bytes=[IO.File]::ReadAllBytes((Join-Path $env:KERN_QA_SOURCE ('skills/kern/'+$name)))
  [pscustomobject]@{RawContentStream=(New-Object IO.MemoryStream(,$bytes))}
}
& $env:KERN_QA_INSTALL -Agent custom -CliPath $env:KERN_QA_EXE -SkillsDir $env:KERN_QA_TARGET -Ref v0.1.0
`)
  const downloadedSkills=path.join(tmp,'downloaded skills'),downloadEnv={KERN_QA_INSTALL:downloaded,KERN_QA_SOURCE:repo,KERN_QA_EXE:exe,KERN_QA_TARGET:downloadedSkills}
  ps(['-File',harness],1,{...downloadEnv,KERN_QA_FAIL:'1'});assert(!fs.existsSync(downloadedSkills))
  ps(['-File',harness],0,downloadEnv)
  assert.equal(fs.readFileSync(path.join(downloadedSkills,'kern/SKILL.zn.md'),'utf8'),fs.readFileSync('skills/kern/SKILL.zn.md','utf8'))
  assert.equal(JSON.parse(fs.readFileSync(path.join(downloadedSkills,'kern/references/kern-location.json'))).source,'github:v0.1.0')
  // Use the generated MCP configuration to start the real published entry.
  const data=path.join(bundle,'data'),notes=path.join(tmp,'Notes');fs.mkdirSync(data);fs.mkdirSync(notes)
  fs.writeFileSync(path.join(data,'config.json'),JSON.stringify({roots:[notes]}))
  const note=path.join(notes,'First note.md');fs.writeFileSync(note,'# Hello\nFrom the installed skill\n')
  const cli=spawnSync(location.executable,['cli','workspace','info','--json'],{encoding:'utf8',windowsHide:true,timeout:19000})
  assert.equal(cli.status,0,cli.stdout+cli.stderr);assert.deepEqual(JSON.parse(cli.stdout).data,{mode:'offline',roots:[notes],allowedRoots:[notes]},'Close personal Kern windows before this test')
  const server=config.mcpServers.kern,child=spawn(server.command,server.args,{windowsHide:true,stdio:'pipe'}),exited=once(child,'close')
  let serial=0;const pending=new Map();let stderr=''
  child.stderr.on('data',x=>stderr+=x)
  const lines=createInterface({input:child.stdout});lines.on('line',text=>{const m=JSON.parse(text);if(m.id!==undefined){pending.get(m.id)?.(m);pending.delete(m.id)}})
  const send=m=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n')
  const request=(method,params)=>new Promise((resolve,reject)=>{const id=++serial,t=setTimeout(()=>reject(Error(method+' timed out '+stderr)),19000);pending.set(id,m=>{clearTimeout(t);resolve(m)});send({id,method,params})})
  try {
    const init=await request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'installed-kern',version:'1'}})
    assert.match(init.result.instructions,/workspace_info.*allowedRoots/);send({method:'notifications/initialized'})
    const list=await request('tools/list',{});assert.equal(list.result.tools.length,13)
    const workspace=await request('tools/call',{name:'workspace_info',arguments:{}});assert.deepEqual(workspace.result.structuredContent.data.allowedRoots,[notes])
    const read=await request('tools/call',{name:'doc_read',arguments:{path:note}});assert.equal(read.result.structuredContent.data.content,'# Hello\nFrom the installed skill\n')
    child.stdin.end();assert.equal((await exited)[0],0,stderr)
  }finally{if(child.exitCode===null){child.kill();await exited};lines.close()}
  console.log('PASS Agent setup: offline bundle, four targets, spaces/Unicode/quotes, idempotence, update backup, custom-file preservation, failure/junction protection, mocked tag download, valid MCP JSON/TOML and real installed CLI/MCP')
  passed=true
}finally{if(passed)await fs.promises.rm(tmp,{recursive:true,force:true,maxRetries:8,retryDelay:100});else console.error('Retained Agent install fixture:',tmp)}
