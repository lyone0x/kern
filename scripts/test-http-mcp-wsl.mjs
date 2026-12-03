import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {desktop} from './test-support/desktop.mjs'
import {connection} from './test-support/tool-request.mjs'
import {mcpClient} from './test-support/mcp-client.mjs'
const code = String.raw`
import sys,json,urllib.request,subprocess
config=json.load(sys.stdin)
route=subprocess.check_output(['ip','-4','route','show','default'],text=True).split()
host=route[route.index('via')+1]
port=config['port']
base='http://'+host+':'+str(port)
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
assert json.load(opener.open(base+'/health',timeout=5))=={'status':'ok','app':'kern'}
headers={'Authorization':'Bearer '+config['token'],'Content-Type':'application/json','Accept':'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'}
def send(frame):
 req=urllib.request.Request(base+'/mcp',json.dumps(dict(jsonrpc='2.0',**frame)).encode(),headers,method='POST')
 with opener.open(req,timeout=8) as r:
  if r.headers.get('Mcp-Session-Id'):headers['Mcp-Session-Id']=r.headers['Mcp-Session-Id']
  return json.load(r) if r.status!=202 else None
send(dict(id=1,method='initialize',params={'protocolVersion':'2025-11-25','capabilities':{},'clientInfo':{'name':'wsl-test','version':'1'}}))
send(dict(method='notifications/initialized'))
tools=send(dict(id=2,method='tools/list',params={}))['result']['tools']
info=send(dict(id=3,method='tools/call',params={'name':'workspace_info','arguments':{}}))['result']['structuredContent']['data']
with opener.open(urllib.request.Request(base+'/mcp',headers=headers,method='DELETE'),timeout=5) as r:assert r.status in (200,204)
print(json.dumps({'tools':len(tools),'roots':info['allowedRoots'],'host':host}))
`
await desktop(9293,async({dir})=>{
 const {url,token}=connection(dir),client=await mcpClient(dir)
 try {
  const expected=await client.tool('workspace_info')
  const child=spawn('wsl.exe',['-d','Ubuntu','--','python3','-c',code],{windowsHide:true,stdio:'pipe'})
  let stdout='',stderr='';child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d)
  child.stdin.end(JSON.stringify({port:Number(new URL(url).port),token}))
  const timer=setTimeout(()=>child.kill(),25000)
  const status=await new Promise(resolve=>child.once('close',resolve));clearTimeout(timer)
  assert.equal(status,0,stderr);const result=JSON.parse(stdout)
  assert.equal(result.tools,13);assert.deepEqual(result.roots,expected.allowedRoots)
  console.log('PASS WSL Ubuntu NAT: host gateway HTTP health + initialize + 13 tools + same allowed roots')
 }finally{await client.close()}
})
