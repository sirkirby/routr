// Local, disposable design study. Which introduction best explains the team? ?variant=A, B, C
// From this worktree: bun --no-env-file site/prototype/build.ts [--serve]
import {resolve, relative, dirname} from 'node:path';
import {mkdirSync} from 'node:fs';
const root=resolve(import.meta.dir,'../..');
const read=(file:string)=>Bun.file(resolve(root,file)).text();
const out=resolve(root,'dist/routr-prototype');
mkdirSync(out,{recursive:true});
const pages=[
 ['Start here','start','Quickstart'],
 ['','install','Install & upgrade'],
 ['','setup','Setup & settings','docs/setup.md'],
 ['','release','What’s new in 1.0','docs/releases/v1.0.0.md'],
 ['Workflows','teams','Local teams'],
 ['','agents','Workers & subagents'],
 ['','accounts','Multiple accounts'],
 ['','watch','Follow the work'],
 ['','review','Verify a result'],
 ['Reference','commands','Command guide'],
 ['','ranking','Account ranking','docs/ranking.md'],
 ['','contracts','CLI contracts','docs/contracts.md'],
 ['','guarantees','Guarantees & data','docs/guarantees.md'],
 ['','telemetry','Telemetry','docs/telemetry.md'],
 ['','otel','OpenTelemetry','docs/opentelemetry.md'],
 ['','glossary','Glossary','GLOSSARY.md'],
 ['Research','evidence','Decision models','docs/evidence.md'],
 ['','harnesses','Harness notes','docs/harnesses.md'],
 ['Help','help','Troubleshooting','docs/troubleshooting.md'],
 ['','agent-install','Install with an agent','INSTALL.md'],
];
const guides=Object.fromEntries((await read('site/prototype/guides.md')).split(/^@@ /m).slice(1).map(s=>[s.split('\n')[0],s.slice(s.indexOf('\n')).trim()]));
const data=[];
for(const [group,id,label,file] of pages){
 let md=file?await read(file):guides[id];
 if(id==='setup')md=md.replace('**Local teams.** Agents','### Local teams\n\nAgents').replace('It writes `~/.config/routr/config.json`','### Configuration file\n\nIt writes `~/.config/routr/config.json`');
 if(id==='help')md=md.replace('## `routr: command not found`',guides.help+'\n\n## `routr: command not found`');
 if(id==='release')md=md.replace(/^#/gm,'').replace(/^# /,'# What’s new in 1.0\n\n## ').replace(/https:\/\/github.com\/sirkirby\/routr\/blob\/v1\.0\.0\/docs\//g,'../');
 if(id==='release')md=md.replace("A Claude Code or Codex session you start there is a lead:", "A fresh, participating Claude Code or Codex session can lead a local team:").replace("A worker a lead starts with `routr launch` joins that", "A worker a lead starts with `routr launch` can join that").replace('a\n  worker routr started are not leads.', 'a\n  worker carrying routr’s worker marker are not leads. A session in a user-supplied, unmarked pane can join as its own lead.').replace('start a new one with\n  `--isolated`','start a new one without `--pane` and with\n  `--isolated`').replace('`send`, `cleanup` and `launch` refuse there with what to do.', 'A blocked channel can prevent `send` and `cleanup`. A detected sandbox blocks a new headless launch or restart. A send to a running worker can still use a reachable channel.');
 if(id==='glossary')md=md.replace(/^# routr/,'# Glossary');
 if(id==='agent-install')md=md.replace('**1. Install.**','## 1. Install\n\n').replace(/\*\*([2-5]\. [^*]+)\.\*\*/g,'## $1\n\n');
 let html=Bun.markdown.html(md,{headings:{ids:true},tables:true,noHtmlBlocks:true,noHtmlSpans:true,autolinks:true});
 html=html.replace(/href="([^"]+)"/g,(_,ref)=>{
   if(ref.startsWith('https://')||ref.includes('://')||ref.startsWith('mailto:')||ref.startsWith('#docs/'))return _;
   const [path,anchor]=ref.split('#');
   const target=path?relative(root,resolve(root,dirname(file||'README.md'),path)):file;
   const match=path?pages.find(p=>p[3]===target):[group,id];
   if(match)return 'href="#docs/'+match[1]+(anchor?'/'+anchor:'')+'"';
   return 'href="https://github.com/sirkirby/routr/blob/main/'+target+(anchor?'#'+anchor:'')+'"';
 }).replaceAll('<table>','<div class="overflow"><table>').replaceAll('</table>','</table></div>');
 data.push({group,id,label,file,html});
}
const mark='data:image/png;base64,'+Buffer.from(await Bun.file(resolve(root,'assets/icons/mark-only/routr-mark-only-128.png')).arrayBuffer()).toString('base64');
const css=await read('site/prototype/style.css');
const switcher=await read('site/prototype/switcher.js');
const app='const pages='+JSON.stringify(data).replaceAll('<','\\u003c')+';\n'+(await read('site/prototype/app.js')).replace('/*SWITCH*/',()=>process.env.NODE_ENV==='production'?'':switcher);
const bundle=(await read('site/prototype/index.html')).replaceAll('@@MARK@@',mark).replace('/*STYLE*/',()=>css).replace('/*APP*/',()=>app);
async function publish(){
 const path=out+'/index.html';
 await Bun.write(path,bundle);
 console.log(path);
 if(Bun.argv.includes('--serve')){
  const server=Bun.serve({hostname:'127.0.0.1',port:4187,fetch(req){
    if(new URL(req.url).pathname!=='/')return new Response('No such page',{status:404});
    return new Response(Bun.file(path),{headers:{'Cache-Control':'no-store','Content-Type':'text/html; charset=utf-8'}});
  }});
  console.log(server.url.href);
 }
}
await publish();
