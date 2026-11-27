const fs=require('node:fs/promises');
exports.connect=async function(port=9229){
 const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();const target=targets.find(t=>t.type==='page'&&!t.url.startsWith('devtools:'));if(!target)throw Error('No owned desktop page');
 const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});let serial=0;const pending=new Map();const events=[];
 ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.method)events.push(m);if(pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(m.error):p.resolve(m.result)}};
 const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method))},20000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))});
 const evaluate=async(fn,arg)=>{const expression=typeof fn==='string'?fn:`(${fn.toString()})(${JSON.stringify(arg)??''})`;const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text+' '+r.exceptionDetails.exception?.description);return r.result?.value};
 const wait=async(fn,arg,timeout=15000)=>{const end=Date.now()+timeout;while(Date.now()<end){if(await evaluate(fn,arg))return;await new Promise(r=>setTimeout(r,75))}throw Error('Condition timeout: '+fn)};
 const click=async selector=>{await wait(s=>!!document.querySelector(s),selector);return evaluate(s=>{const e=document.querySelector(s);e.scrollIntoView({block:'nearest'});e.click()},selector)};
 const key=async(key,code,virtualKey,modifiers=0)=>{await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:virtualKey,modifiers});await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:virtualKey,modifiers})};
 const text=async text=>send('Input.insertText',{text});
 const screenshot=async path=>{const {data}=await send('Page.captureScreenshot',{format:'png'});await fs.writeFile(path,Buffer.from(data,'base64'))};
 return {events,send,evaluate,wait,click,key,text,screenshot,close:()=>ws.close()};
};
