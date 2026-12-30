// Local circuit design study.
// From this worktree: bun --no-env-file site/prototype/build.ts [--serve]
import {resolve, relative, dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {HARNESSES,KINDS} from '../../src/harnesses/harnesses.ts';
import {mkdirSync} from 'node:fs';
const root=resolve(import.meta.dir,'../..');
const read=(file:string)=>Bun.file(resolve(root,file)).text();
const out=resolve(root,'dist/routr-prototype');
mkdirSync(out,{recursive:true});
const harnessList=KINDS.map(id=>({id,label:HARNESSES[id].label,multiple:!!HARNESSES[id].folder}));
const guide=(id:string)=>'site/prototype/guides/'+id+'.md';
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
 ['','team-help','Team questions',guide('help')],
 ['','agent-install','Install with an agent','INSTALL.md'],
];
for(const row of pages)row[3]??=guide(row[1]);
// Keep the working tree's unreleased instructions out of the stable reference and search index.
const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024});
const tags=git('tag','--merged','HEAD','--sort=-v:refname').split('\n').filter(tag=>/^v\d+\.\d+\.\d+$/.test(tag));
const stable=tags[0];
if(!stable)throw Error('Build the prototype with stable release tags available');
const published=(file:string)=>git('show','refs/tags/'+stable+':'+file);
const changelog=published('CHANGELOG.md');
const entries=[...changelog.matchAll(/^## (v\d+\.\d+\.\d+) — (\d{4}-\d\d-\d\d)\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)];
const releases=entries.map(([,version,date,section])=>{
 const file='docs/releases/'+version+'.md';
 if(!section.includes('('+file+')'))throw Error('Missing notes link for '+version);
 const changes=section.replace(/\[Full notes\]\([^)]+\)/,'').trim();
 return {version,date,changes,file};
});
if(releases[0]?.version!==stable)throw Error('Missing changelog entry for '+stable);
function markdown(md:string,file:string){
 return Bun.markdown.html(md,{headings:{ids:true},tables:true,noHtmlBlocks:true,noHtmlSpans:true,autolinks:true})
 .replace(/href="([^"]+)"/g,(_,ref)=>{
   const repo='https://github.com/sirkirby/routr/blob/';
   if(ref.startsWith(repo+'main/docs/'))ref=ref.slice((repo+'main').length);
   if(ref.includes('://')||ref.startsWith('mailto:')||ref.startsWith('#docs/'))return _;
   const [path,anchor]=ref.split('#');
   const target=!path?file:path.startsWith('/')?path.slice(1):relative(root,resolve(root,dirname(file),path));
   const id=pages.find(row=>row[3]===target)?.[1]??releases.find(r=>r.file===target)?.version;
   if(id)return 'href="#docs/'+id+(anchor?'/'+anchor:'')+'"';
   return 'href="'+repo+stable+'/'+target+(anchor?'#'+anchor:'')+'"';
 }).replaceAll('<table>','<div class="overflow"><table>').replaceAll('</table>','</table></div>');
}
const notes=[];
for(const r of releases){
 const md=published(r.file);
 const first=md.match(/^## (.+)$/m)?.[1]??'Release notes';
 const title=first.startsWith('Upgrading')?'Upgrade guidance and changes':first.replace(/[\x60*]/g,'');
 const html='<h1>'+r.version+'</h1><p class="releaseStamp">'+r.date+'</p><details class="changes"><summary>Changelog for this version</summary>'+markdown(r.changes,'CHANGELOG.md')+'</details>'+markdown(md,r.file);
 notes.push({group:'Releases',label:r.version,id:r.version,file:r.file,md,title,html,date:r.date});
}
const stableGuides=new Set(['install','accounts','commands']);
const data=[];
for(const [group,id,label,file] of pages){
 const draft=file.startsWith('site/prototype/guides/');
 const edition=!draft?'Stable · '+stable:stableGuides.has(id)?'Guide · '+stable:'Design preview';
 const md=draft?await read(file):published(file);
 let html=markdown(md,file);
 if(id==='releases'){
  html='<h1>Releases</h1><p>Choose a version for upgrade instructions, changes and verification notes. The <a href="#docs/teams">local teams preview</a> is still in development.</p>';
 }
 if(id==='setup')html=html.replace('<p>It writes <code>~/.config/routr/config.json','<h3 id="configuration-file">Configuration file</h3><p>It writes <code>~/.config/routr/config.json');
 if(id==='agent-install')html=html.replace(/<p><strong>(\d+)\. ([^<]+)\.<\/strong>/g,'<h2 id="step-$1">$1. $2</h2><p>');
 if(id==='glossary')html=html.replace('>routr</h1>','>Glossary</h1>');
 data.push({group,id,label,file,html,md,edition});
}
const inline=(v:unknown)=>JSON.stringify(v).replaceAll('<','\\u003c');
const mark='data:image/png;base64,'+Buffer.from(await Bun.file(resolve(root,'assets/icons/mark-only/routr-mark-only-128.png')).arrayBuffer()).toString('base64');
const css=await read('site/prototype/style.css');
const app='const pages='+inline(data)+',notes='+inline(notes)+',registry='+inline(harnessList)+';\n'+await read('site/prototype/app.js');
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
