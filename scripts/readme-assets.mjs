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
 let flow=start(300,zh?'Agent 在线与离线协作':'Agent collaboration, online and offline',zh?'外部 Agent 经统一 CLI/MCP 入口，桌面运行时通过 Named Pipe，关闭时使用无头内核，均访问授权 Markdown 目录。':'Agents use the same CLI/MCP entry point. A running desktop receives requests over Named Pipe; otherwise the headless core operates on authorized local Markdown files.');
 flow+=`<style>.track,.pulse{fill:none;stroke-width:1.5;stroke-linejoin:round}.track{stroke:${c.border}}.pulse{stroke:${c.accent};stroke-linecap:round;stroke-dasharray:6 10;animation:flow 2.8s linear infinite}@keyframes flow{from{stroke-dashoffset:32}to{stroke-dashoffset:0}}@media(prefers-reduced-motion:reduce){.pulse{animation:none;stroke-dasharray:none;opacity:.7}}</style>`;
 for(const d of ['M174 160H214','M370 160H392V108H416','M392 160V236H416','M620 108H644V160H666','M620 236H644V160'])flow+=`<path class="track" d="${d}"/><path class="pulse" d="${d}"/>`;
 flow+=card(16,116,158,88)+text(30,143,zh?'外部 Agent':'AI agents',16,'',600)+text(30,167,'Claude Code · Codex',12,'muted')+text(30,187,zh?'MCP 客户端':'MCP clients',12,'muted');
 flow+=card(214,116,156,88)+text(228,144,'kern-cli.exe',14,'mono',600)+text(228,168,'CLI · JSON',13,'muted')+text(228,188,'MCP · Stdio',13,'muted');
 flow+=text(416,60,zh?'桌面已运行 · Named Pipe':'Desktop open · Named Pipe',12,'muted')+card(416,72,204,96,true)+text(430,96,'kern.exe',15,'mono',600);
 flow+=`<rect x="428" y="106" width="180" height="23" rx="4" fill="${c.card}" stroke="${c.tintBorder}"/>`+text(437,122,zh?'Agent：观察与撤回':'Agent: review and undo',12);
 flow+=`<rect x="428" y="134" width="180" height="23" rx="4" fill="${c.card}" stroke="${c.tintBorder}"/>`+text(437,150,zh?'人类：保持编辑现场':'Human: keep writing',12);
 flow+=text(416,193,zh?'桌面已关闭 · 无头执行':'Desktop closed · Headless',12,'muted')+card(416,205,204,73)+text(430,229,zh?'Go 核心':'Go core',15,'',600)+text(430,250,zh?'读取配置 · 原子写盘':'Config · Atomic writes',12,'muted')+text(430,268,zh?'执行完退出':'Exit when finished',12,'muted');
 flow+=card(666,116,158,96)+text(680,143,zh?'本地 Markdown':'Markdown folders',14,'',600)+text(680,169,'.md + ./assets',12,'mono')+text(680,191,zh?'不创建 .kern/':'No .kern/ folder',12,'muted');
 flow+='</svg>\n';
 fs.writeFileSync(path.join(out,`agent-flow${suffix}-${theme}.svg`),flow);
 let chart=start(340,zh?'Kern 实测与产品目标':'Kern measurements and product targets',zh?'三个独立零起点坐标：启动 1586ms 对目标350ms；内存192.1MB对目标120MB；大文件打开中位数29.9ms对目标50ms。目标不是竞品结果。':'Three independent zero-based scales: startup 1586ms versus a 350ms target; memory 192.1MB versus 120MB; median large-file open 29.9ms versus 50ms. Targets are not competitor results.');
 chart+=`<rect x="24" y="20" width="14" height="10" rx="3" fill="${c.accent}"/>`+text(45,30,zh?'Kern 实测':'Kern measured',12,'muted')+`<rect x="204" y="20" width="14" height="10" rx="3" fill="${c.base}"/>`+text(225,30,zh?'产品目标（非竞品）':'Product target (not a competitor)',12,'muted')+text(680,30,zh?'越低越好':'Lower is better',12,'muted');
 const rows=[{y:58,label:zh?'新进程恢复正文':'Startup to restored text',detail:zh?'3 标签 · 1 次发行样本':'3 tabs · 1 release run',max:2000,unit:'ms',a:startup,b:samples.targets.startupMs,value:Math.round(startup).toLocaleString('en-US')+' ms',target:'350 ms'}, {y:147,label:zh?'空闲私有工作集':'Idle private working set',detail:zh?'3 标签 · 含全部 WebView2':'3 tabs · All WebView2 processes',max:250,unit:'MB',a:memory,b:samples.targets.privateWorkingSetMB,value:memory.toFixed(1)+' MB',target:'120 MB'}, {y:236,label:zh?'大文件打开':'Large-file open',detail:zh?'6,002 行 · 3 次中位数':'6,002 lines · Median of 3',max:60,unit:'ms',a:large,b:samples.targets.largeOpenMsExclusive,value:large.toFixed(1)+' ms',target:'50 ms'}];
 for(const r of rows){chart+=text(24,r.y+18,r.label,14,'',600)+text(24,r.y+39,r.detail,11,'muted');for(let t=0;t<=4;t++){const x=278+t*88;chart+=`<path d="M${x} ${r.y+1}V${r.y+46}" stroke="${c.subtle}"/>`;chart+=text(x-3,r.y+61,(r.max*t/4).toString(),10,'muted mono')}
 chart+=`<rect x="278" y="${r.y+5}" width="${(352*r.a/r.max).toFixed(3)}" height="13" rx="4" fill="${c.accent}"/><rect x="278" y="${r.y+29}" width="${(352*r.b/r.max).toFixed(3)}" height="13" rx="4" fill="${c.base}"/>`+text(682,r.y+17,r.value,14,'mono',600)+text(682,r.y+41,r.target,12,'muted mono')+text(660,r.y+61,r.unit,10,'muted');}
 chart+='</svg>\n';fs.writeFileSync(path.join(out,`benchmark${suffix}-${theme}.svg`),chart);
}
console.log('Generated light/dark English/Chinese flow and benchmark SVGs')
