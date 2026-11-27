// Test what actually ships. No installation, registry change, external service or personal notes required.
import {checkResources} from './test-support/pe-icon.mjs'
import {releaseVersion} from './release-version.mjs'
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {spawnSync} from 'node:child_process'
const root=fs.mkdtempSync(path.join(os.tmpdir(),'kern-package-')),portable=path.join(root,'Portable with spaces'),image=path.join(root,'MSI image');fs.mkdirSync(image)
const built=JSON.parse(spawnSync(path.resolve('dist/kern-cli.exe'),['--version'],{encoding:'utf8',windowsHide:true}).stdout).data.version
const info=releaseVersion(process.env.KERN_VERSION || built);assert.equal(info.version,built)
const prefix=`Kern-${info.version}-windows-amd64`,zip=path.resolve('release',prefix+'-portable.zip'),msi=path.resolve('release',prefix+'.msi'),statement=fs.readFileSync(path.resolve('release',prefix+'.sha256'),'utf8')
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');const write=(file,obj)=>fs.writeFileSync(file,JSON.stringify(obj));
function run(exe,args,options={}) {const r=spawnSync(exe,args,{encoding:'utf8',timeout:60000,windowsHide:true,...options});assert.equal(r.status,0,`${exe}: ${r.error||r.stderr||r.stdout||r.status}`);return r.stdout.trim()}
const ps=(args,env={})=>run('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass',...args],{env:{...process.env,...env}})
const cli=(dir,args)=>JSON.parse(run(path.join(dir,'kern-cli.exe'),['cli',...args,'--json'],{cwd:root})).data
const timings={};const perf={};let passed=false
try {
  const exes=['kern.exe','kern-cli.exe'].map(name=>path.resolve('release',name))
  const license=path.resolve('release','LICENSE')
  const expected=[...(!info.prerelease?[msi]:[]),zip,...exes,license].map(file=>sha(file)+'  '+path.basename(file)).join('\n')+'\n'
  assert.equal(sha(license),sha('LICENSE'),'Standalone release license must match the source')
  for(const exe of exes)assert.equal(sha(exe),sha(path.join('dist',path.basename(exe))))
  assert.equal(statement,expected,'SHA-256 manifest must match exact payloads and use LF filenames')
  ps(['-Command','Expand-Archive -LiteralPath $env:KERN_QA_ZIP -DestinationPath $env:KERN_QA_DIR'],{KERN_QA_ZIP:zip,KERN_QA_DIR:portable})
  const publicFiles=['LICENSE','guide/AGENT_SETUP.md','guide/AGENT_SETUP.en.md','guide/RELEASE_NOTES.md','guide/RELEASE_NOTES.en.md','integrations/install-agent.ps1','skills/kern/SKILL.md','skills/kern/SKILL.zn.md']
  const payloads=['kern.exe','kern-cli.exe',...publicFiles]
  const shipped=fs.readdirSync(portable,{recursive:true}).filter(p=>fs.statSync(path.join(portable,p)).isFile()).map(p=>p.replaceAll('\\','/')).sort()
  assert.deepEqual(shipped,[...payloads,'portable.flag'].sort(),'Ship only executables, the project license, public guides and the Agent integration')
  // Windows Installer parses PROPERTY="value with spaces", not a quoted whole assignment.
  if(!info.prerelease) run('msiexec.exe',['/qn','/norestart','/l*v',`"${path.join(root,'extract.log')}"`,'/a',`"${msi}"`,`TARGETDIR="${image}"`],{windowsVerbatimArguments:true})
  for(const name of payloads){if(!info.prerelease){const found=fs.readdirSync(image,{recursive:true}).find(p=>p.replaceAll('\\','/').endsWith('/'+name));assert(found,name);assert.equal(sha(path.join(image,found)),sha(path.join(portable,name)))}assert.equal(sha(path.join(portable,name)),sha(name.endsWith('.exe')?path.join('dist',name):name))}
  // The bundled installer must resolve the adjacent executable and work offline.
  const agentDir=path.join(root,'Agent skills')
  ps(['-File',path.join(portable,'integrations/install-agent.ps1'),'-Agent','custom','-SkillsDir',agentDir])
  assert.equal(JSON.parse(fs.readFileSync(path.join(agentDir,'kern/references/kern-location.json'))).executable,path.join(portable,'kern-cli.exe'))
  assert.equal(sha(path.join(agentDir,'kern/SKILL.md')),sha(path.join(portable,'skills/kern/SKILL.md')))
  const ico=path.join(root,'expected.ico');run(process.execPath,['scripts/windows-icon.mjs',ico]);checkResources(path.join(portable,'kern.exe'),ico)
  assert.equal(JSON.parse(run(path.join(portable,'kern-cli.exe'),['--version'])).data.version,info.version)
  assert.equal(ps(['-Command','(Get-Item -LiteralPath $env:KERN_QA_EXE).VersionInfo.ProductVersion'],{KERN_QA_EXE:path.join(portable,'kern.exe')}),info.version)
  if(process.argv.includes('--package-only')) {
    console.log('PASS package: exact SHA-256 manifest, standalone executables, ZIP, applicable MSI, embedded icons and version '+info.version)
  } else {
  const notes=path.join(root,'Notes'),detached=path.join(root,'Detached file.md');fs.mkdirSync(notes);assert.equal(cli(portable,['workspace','info']).mode,'offline','Do not run while a personal Kern desktop is open');const data=path.join(portable,'data');assert(fs.statSync(data).isDirectory());const files=['A.md','B.md','C.md'].map(p=>path.join(notes,p));for(const [i,file] of files.entries())fs.writeFileSync(file,i?'# Ordinary '+i+'\ntext':'# InitialReleaseMarker\ntext');fs.writeFileSync(detached,'# SecondReleaseMarker\ntext');write(path.join(data,'config.json'),{roots:[notes],autoSave:false});write(path.join(data,'session.json'),{tabs:files,activePath:files[0],collapsedRoots:[notes]})
  for(let i=0;i<5;i++) {let version=cli(portable,['doc','outline','--path',files[0]]).version;for(const [name,args] of Object.entries({read:['doc','read','--path',files[0]],outline:['doc','outline','--path',files[0]],patch:['doc','patch','--path',files[0],'--op','append','--section-id','sec:InitialReleaseMarker#1','--content','test '+i,'--expected-version',version]})){const t=performance.now();cli(portable,args);(timings[name]??=[]).push(+(performance.now()-t).toFixed(2))}}
  Object.assign(perf,JSON.parse(ps(['-File','scripts/test-support/release-window.ps1','-AppDir',portable,'-SecondFile',detached,'-EditorName','Markdown 预览编辑器'])));delete perf.memory.descendants;perf.cliMs=timings;assert.equal(JSON.parse(fs.readFileSync(path.join(data,'session.json'))).activePath,detached);assert.equal(cli(portable,['workspace','info']).mode,'offline');assert.deepEqual(fs.readdirSync(notes).sort(),['A.md','B.md','C.md']);console.log(JSON.stringify(perf));console.log('PASS release: SHA-256, portable flag, MSI administrative extraction, both payloads identical, real release editor + CLI, second launch, no resident WebView2')
  }
  passed=true
}finally{if(passed)await fs.promises.rm(root,{recursive:true,force:true,maxRetries:12,retryDelay:150});else console.error('Retained package test:',root)}
