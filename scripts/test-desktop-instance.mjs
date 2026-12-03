import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {desktop} from './test-support/desktop.mjs'
await desktop(9292,async({c,dir,notes,data,delay,restart})=>{
 const second=async(file)=>{
  const child=spawn(path.join(dir,'kern.exe'),[file],{cwd:dir,stdio:'ignore'})
  const timer=setTimeout(()=>child.kill(),8000)
  const code=await new Promise(resolve=>child.once('exit',resolve));clearTimeout(timer)
  assert.equal(code,0,'second launch should hand off and exit')
  await c.wait(p=>[...document.querySelectorAll('[role=tab]')].some(t=>t.title===p),file)
 }
 const outside=path.join(dir,'unmounted.md');fs.writeFileSync(outside,'# Outside mounted roots\n')
 await second(outside)
 assert(!JSON.parse(fs.readFileSync(path.join(data,'config.json'))).roots.includes(dir))
 c=await restart()
 const next=path.join(notes,'second.md');fs.writeFileSync(next,'# Second\n');await second(next)
 console.log('PASS desktop single instance: MCP disabled, second launch/file forwarding, unmounted file does not grant Agent access, normal restart')
},{config:{mcpHttp:{enabled:false,port:27182,token:''}}})
