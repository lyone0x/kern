// Rebuild README diagrams from the checked-in measurement samples.
// Run from the repository root: node scripts/readme-assets.mjs
import fs from 'node:fs';import path from 'node:path';
const root=process.cwd(),out=path.join(root,'guide/assets');fs.mkdirSync(out,{recursive:true});
const themes={light:{frame:'#E9EBEF',card:'#FBFBFC',border:'#D8DCE3',subtle:'#E4E7EC',text:'#24272E',muted:'#5C6370',accent:'#2B66D2',tint:'#E6EDF8',tintBorder:'#C4D4EE',base:'#C4CBD6'},dark:{frame:'#1E2127',card:'#252930',border:'#313640',subtle:'#2B3039',text:'#CED3DB',muted:'#99A0AC',accent:'#7DB2F2',tint:'#2A3444',tintBorder:'#3D4F6D',base:'#464D5B'}};
const samples=JSON.parse(fs.readFileSync('guide/benchmarks.json','utf8'));
const startup=samples.releaseRun.coldInteractiveMs,memory=samples.releaseRun.privateWorkingSetBytes/1e6,large=[...samples.editorRun.largeClickMs].sort((a,b)=>a-b)[1];
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
for(const [theme,c]of Object.entries(themes))for(const lang of ['en','zh']){
 const zh=lang==='zh',suffix=zh?'-zh':'';
 const start=(h,title,desc)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 ${h}" role="img" aria-labelledby="title desc"><title id="title">${esc(title)}</title><desc id="desc">${esc(desc)}</desc><style>text{font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei UI',sans-serif;fill:${c.text}}.muted{fill:${c.muted}}.mono{font-family:'JetBrains Mono',ui-monospace,'Cascadia Code',Consolas,monospace}</style><rect x=".5" y=".5" width="839" height="${h-1}" rx="8" fill="${c.frame}" stroke="${c.border}"/>`;
 const text=(x,y,t,size=14,cls='',weight=400)=>`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}"${cls?` class="${cls}"`:''}>${esc(t)}</text>`;
 const card=(x,y,w,h,highlight=false)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${highlight?c.tint:c.card}" stroke="${highlight?c.tintBorder:c.border}"/>`;
 let flow=start(220,zh?'HTTP MCP 协作':'HTTP MCP collaboration',zh?'Windows、WSL 和 Linux 虚拟机中的 Agent 连接运行中的 Windows Kern，按授权访问 Markdown。':'Agents on Windows, WSL and a Linux VM connect to the running Windows Kern desktop and its authorized Markdown folders.');
 for(const [x,title,detail] of [[16,zh?'外部 Agent':'AI agents','Windows · WSL · VM'],[290,'kern.exe','HTTP MCP · Bearer Token'],[564,zh?'授权笔记':'Authorized notes','.md + assets']]) {
  flow+=card(x,60,260,100)+text(x+16,92,title,16,'',600)+text(x+16,122,detail,13,'muted');
 }
 flow+=text(306,185,zh?'关闭窗口即停止 Agent 访问':'Closing the window stops Agent access',12,'muted');
 flow+='</svg>\n';fs.writeFileSync(path.join(out,`agent-flow${suffix}-${theme}.svg`),flow);
 let chart=start(340,zh?'Kern 实测与产品目标':'Kern measurements and product targets',zh?'三个独立零起点坐标：启动 1586ms 对目标350ms；内存192.1MB对目标120MB；大文件打开中位数29.9ms对目标50ms。目标不是竞品结果。':'Three independent zero-based scales: startup 1586ms versus a 350ms target; memory 192.1MB versus 120MB; median large-file open 29.9ms versus 50ms. Targets are not competitor results.');
 chart+=`<rect x="24" y="20" width="14" height="10" rx="3" fill="${c.accent}"/>`+text(45,30,zh?'Kern 实测':'Kern measured',12,'muted')+`<rect x="204" y="20" width="14" height="10" rx="3" fill="${c.base}"/>`+text(225,30,zh?'产品目标（非竞品）':'Product target (not a competitor)',12,'muted')+text(680,30,zh?'越低越好':'Lower is better',12,'muted');
 const rows=[{y:58,label:zh?'新进程恢复正文':'Startup to restored text',detail:zh?'3 标签 · 1 次发行样本':'3 tabs · 1 release run',max:2000,unit:'ms',a:startup,b:samples.targets.startupMs,value:Math.round(startup).toLocaleString('en-US')+' ms',target:'350 ms'}, {y:147,label:zh?'空闲私有工作集':'Idle private working set',detail:zh?'3 标签 · 含全部 WebView2':'3 tabs · All WebView2 processes',max:250,unit:'MB',a:memory,b:samples.targets.privateWorkingSetMB,value:memory.toFixed(1)+' MB',target:'120 MB'}, {y:236,label:zh?'大文件打开':'Large-file open',detail:zh?'6,002 行 · 3 次中位数':'6,002 lines · Median of 3',max:60,unit:'ms',a:large,b:samples.targets.largeOpenMsExclusive,value:large.toFixed(1)+' ms',target:'50 ms'}];
 for(const r of rows){chart+=text(24,r.y+18,r.label,14,'',600)+text(24,r.y+39,r.detail,11,'muted');for(let t=0;t<=4;t++){const x=278+t*88;chart+=`<path d="M${x} ${r.y+1}V${r.y+46}" stroke="${c.subtle}"/>`;chart+=text(x-3,r.y+61,(r.max*t/4).toString(),10,'muted mono')}
 chart+=`<rect x="278" y="${r.y+5}" width="${(352*r.a/r.max).toFixed(3)}" height="13" rx="4" fill="${c.accent}"/><rect x="278" y="${r.y+29}" width="${(352*r.b/r.max).toFixed(3)}" height="13" rx="4" fill="${c.base}"/>`+text(682,r.y+17,r.value,14,'mono',600)+text(682,r.y+41,r.target,12,'muted mono')+text(660,r.y+61,r.unit,10,'muted');}
 chart+='</svg>\n';fs.writeFileSync(path.join(out,`benchmark${suffix}-${theme}.svg`),chart);
}
console.log('Generated light/dark English/Chinese flow and benchmark SVGs')
