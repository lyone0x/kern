import net from 'node:net';import {randomBytes} from 'node:crypto';
// Isolated Windows desktop fixture. Only the child we launch may be closed.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {spawn,spawnSync} from 'node:child_process';import {setTimeout as delay} from 'node:timers/promises';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
const {connect}=createRequire(import.meta.url)('./desktop-cdp.cjs');const dist=fileURLToPath(new URL('../../dist/',import.meta.url));
export async function desktop(port, run, options={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kern-desktop-test-')),notes=path.join(dir,'Notes'),data=path.join(dir,'data');fs.mkdirSync(notes);fs.mkdirSync(data);for(const exe of ['kern.exe'])fs.copyFileSync(path.join(options.executableDir ?? process.env.KERN_TEST_EXECUTABLE_DIR ?? dist,exe),path.join(dir,exe));
 const note=path.join(notes,'human.md'),back=path.join(notes,'background.md'),fresh=path.join(notes,'new.md');const raw='\ufeff---\r\ntitle: Demo\r\n---\r\n# A\r\noriginal\r\n# B\r\nlast\r\n';fs.writeFileSync(note,options.raw??raw);fs.writeFileSync(back,'# Other\nbackground\n');
 const initial = await options.prepare?.({dir,notes,note,back,data});
 const probe=net.createServer();await new Promise(r=>probe.listen(0,'0.0.0.0',r));const mcpPort=process.env.KERN_TEST_MCP_PORT ? Number(process.env.KERN_TEST_MCP_PORT) : probe.address().port;await new Promise(r=>probe.close(r));
 fs.writeFileSync(path.join(data,'config.json'),JSON.stringify({roots:[notes],autoSave:false,checkUpdates:false,mcpHttp:{enabled:true,port:mcpPort,token:randomBytes(32).toString('hex')},...options.config}));fs.writeFileSync(path.join(data,'session.json'),JSON.stringify({tabs:[note,back],activePath:note,collapsedRoots:[notes],...options.session,...initial}));
 function cli(args,code){const r=spawnSync(process.execPath,[fileURLToPath(new URL('./tool-request.mjs',import.meta.url)),JSON.stringify({dir,argv:args})],{windowsHide:true,encoding:'utf8',timeout:19000});assert.equal(r.status,0,r.stderr);const j=JSON.parse(r.stdout);if(code){assert.equal(j.error?.code,code,JSON.stringify(j));return j.error}assert(j.ok,JSON.stringify(j));return j.data}
 let occupied=false;try{await fetch(`http://127.0.0.1:${port}/json/version`);occupied=true}catch{}assert(!occupied,'debug port already in use');const start=performance.now();const launchExe=process.env.KERN_TEST_LAUNCH_EXECUTABLE ?? path.join(dir,'kern.exe');let proc=spawn(launchExe,['--data-dir',data,'--debug-port',String(port)],{cwd:dir,stdio:'ignore',env:{...process.env,...options.env}});let c,ok=false;
 try{for(let i=0;i<160&&!c&&proc.exitCode===null;i++){try{c=await connect(port)}catch{await delay(50)}}assert(c,'No owned debug window. Run make dev first.');await c.wait(()=>!!document.querySelector('.cm-content,.ProseMirror'));const readyMs=performance.now()-start;
 const button=async(label,scope='body')=>{const x={label,scope};const match=({label,scope})=>[...document.querySelectorAll(scope+' button')].some(b=>b.textContent.trim()===label&&!b.disabled);await c.wait(match,x);await c.evaluate(({label,scope})=>[...document.querySelectorAll(scope+' button')].find(b=>b.textContent.trim()===label&&!b.disabled).click(),x)};
 // Restart only this fixture's saved session; a pending close dialog is a failure.
 const restart=async(beforeStart,{crash=false,discard=false}={})=>{
  if(crash) proc.kill();
  else {
   await c.click('button.window-close');
   if(discard){await c.wait(()=>!!document.querySelector('[role="dialog"]'));await button('不保存','[role="dialog"]')}
  }
  for(let i=0;i<100&&proc.exitCode===null;i++)await delay(50);
  if(!crash)assert.equal(proc.exitCode,0,'Owned window did not close cleanly before restart');
  else assert(proc.exitCode!==null||proc.signalCode!==null,'Owned process did not terminate');c.close();
  await beforeStart?.();
  proc=spawn(launchExe,['--data-dir',data,'--debug-port',String(port)],{cwd:dir,stdio:'ignore',env:{...process.env,...options.env}});c=undefined;
  for(let i=0;i<160&&!c&&proc.exitCode===null;i++){try{c=await connect(port)}catch{await delay(50)}}
  assert(c,'Restarted owned window did not become available');await c.wait(()=>!!document.querySelector('.cm-content,.ProseMirror'));
  return c;
 };
 await run({dir,notes,data,note,back,fresh,raw:options.raw??raw,cli,c,button,proc,readyMs,delay,restart});await c.click('button.window-close');for(let i=0;i<60&&proc.exitCode===null;i++){if(await c.evaluate(()=>!!document.querySelector('[role="dialog"]')).catch(()=>false)){await button('不保存','[role="dialog"]');break}await delay(50);if(proc.exitCode!==null)break}for(let i=0;i<100&&proc.exitCode===null;i++)await delay(50);assert.equal(proc.exitCode,0);ok=true;
 }finally{c?.close();if(proc.exitCode===null)proc.kill();if(ok){for(let i=0;;i++){try{await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});break}catch(e){if(i>=18)throw e;await delay(350)}}}else console.error('Isolated test retained:',dir)}
}
