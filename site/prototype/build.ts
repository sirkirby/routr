// Local, disposable design study. Which introduction best explains the team? ?variant=A, B, C
// From this worktree: bun --no-env-file site/prototype/build.ts [--serve]
import {resolve, relative, dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {HARNESSES,KINDS} from '../../src/harnesses/harnesses.ts';
import {leadHarnesses} from '../../src/teams/leads.ts';
import {mkdirSync} from 'node:fs';
const root=resolve(import.meta.dir,'../..');
const read=(file:string)=>Bun.file(resolve(root,file)).text();
const out=resolve(root,'dist/routr-prototype');
mkdirSync(out,{recursive:true});
const harnessList=KINDS.map(id=>({id,label:HARNESSES[id].label,lead:leadHarnesses().includes(id),multiple:!!HARNESSES[id].folder}));
const pages=[
 ['Start here','start','Quickstart'],
 ['','install','Install & upgrade'],
 ['','setup','Setup & settings','docs/setup.md'],
 ['','releases','Releases','CHANGELOG.md'],
 ['Workflows','teams','Local teams'],
 ['','agents','Workers & subagents'],
 ['','accounts','Multiple accounts'],
 ['','watch','Follow the work'],
 ['','review','Steering & review'],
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
const guide=(id:string)=>'site/prototype/guides/'+id+'.md';
for(const row of pages)row[3]??=guide(row[1]);
const changelog=await read('CHANGELOG.md');
const tags=new Set(execFileSync('git',['tag','--merged','HEAD'],{cwd:root,encoding:'utf8'}).trim().split('\n'));
const entries=[...changelog.matchAll(/^## (v\d+\.\d+\.\d+) — (\d{4}-\d\d-\d\d)\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)];
const releases=entries.map(([,version,date,section])=>{
 const file='docs/releases/'+version+'.md';
 if(!section.includes('('+file+')'))throw Error('Missing notes link for '+version);
 const changes=section.replace(/\[Full notes\]\([^)]+\)/,'').trim();
 return {version,date,changes,file,preview:!tags.has(version)};
});
if(!releases.length)throw Error('No changelog entries');
function markdown(md:string,file:string,preview?:string){
 return Bun.markdown.html(md,{headings:{ids:true},tables:true,noHtmlBlocks:true,noHtmlSpans:true,autolinks:true})
 .replace(/href="([^"]+)"/g,(_,ref)=>{
   // Keep historical references pinned. The preview tag doesn't exist yet.
   const repo='https://github.com/sirkirby/routr/blob/';
   if(preview&&ref.startsWith(repo+preview+'/docs/'))ref=ref.slice((repo+preview).length);
   if(ref.startsWith(repo+'main/docs/'))ref=ref.slice((repo+'main').length);
   if(ref.includes('://')||ref.startsWith('mailto:')||ref.startsWith('#docs/'))return _;
   const [path,anchor]=ref.split('#');
   const target=!path?file:path.startsWith('/')?path.slice(1):relative(root,resolve(root,dirname(file),path));
   const id=pages.find(row=>row[3]===target)?.[1]??releases.find(r=>r.file===target)?.version;
   if(id)return 'href="#docs/'+id+(anchor?'/'+anchor:'')+'"';
   return 'href="https://github.com/sirkirby/routr/blob/main/'+target+(anchor?'#'+anchor:'')+'"';
 }).replaceAll('<table>','<div class="overflow"><table>').replaceAll('</table>','</table></div>');
}
const notes=[];
for(const r of releases){
 const md=await read(r.file);
 const first=md.match(/^## (.+)$/m)?.[1]??'Release notes';
 const title=first.startsWith('Upgrading')?'Upgrade guidance and changes':first.replace(/[\x60*]/g,'');
 const intro=r.preview?'Preview · Not yet tagged':r.date;
 const html='<h1>'+r.version+'</h1><p class="releaseStamp">'+intro+'</p><details class="changes"><summary>Changelog for this version</summary>'+markdown(r.changes,'CHANGELOG.md')+'</details>'+markdown(md,r.file,r.preview?r.version:undefined);
 notes.push({group:'Releases',label:r.version,id:r.version,file:r.file,md,title,html,preview:r.preview,date:r.date});
}
const data=[];
for(const [group,id,label,file] of pages){
 const md=await read(file);
 let html=markdown(md,file);
 let extra='';
 if(id==='releases'){
  html='<h1>Releases</h1><p>Choose a version for upgrade instructions, changes and verification notes.</p>';
 }
 if(id==='help'){
  extra=await read(guide('help'));
  html=html.replace(/<h2 /,()=>markdown(extra,guide('help'))+'<h2 ');
 }
 if(id==='setup')html=html.replace('<p>It writes <code>~/.config/routr/config.json','<h3 id="configuration-file">Configuration file</h3><p>It writes <code>~/.config/routr/config.json').replace('<p><strong>Local teams.</strong>','<h3 id="local-teams">Local teams</h3><p>');
 if(id==='agent-install')html=html.replace(/<p><strong>(\d+)\. ([^<]+)\.<\/strong>/g,'<h2 id="step-$1">$1. $2</h2><p>');
 if(id==='glossary')html=html.replace('>routr</h1>','>Glossary</h1>');
 data.push({group,id,label,file,html,md,extra});
}
const inline=(v:unknown)=>JSON.stringify(v).replaceAll('<','\\u003c');
const mark='data:image/png;base64,'+Buffer.from(await Bun.file(resolve(root,'assets/icons/mark-only/routr-mark-only-128.png')).arrayBuffer()).toString('base64');
const css=await read('site/prototype/style.css');
const switcher=await read('site/prototype/switcher.js');
const app='const pages='+inline(data)+',notes='+inline(notes)+',registry='+inline(harnessList)+';\n'+(await read('site/prototype/app.js')).replace('/*SWITCH*/',()=>process.env.NODE_ENV==='production'?'':switcher);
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
