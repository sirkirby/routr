// Build static HTML from the site guides and the published stable reference.
import {resolve, relative, dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {HARNESSES,KINDS} from '../src/harnesses/harnesses.ts';
import {releaseDownloads} from './downloads.ts';
import {releaseIndex} from './releases.ts';
import {newer} from '../src/platform/version.ts';
import {mkdirSync} from 'node:fs';
const root=resolve(import.meta.dir,'..');
const read=(file:string)=>Bun.file(resolve(root,file)).text();
const out=resolve(root,'dist/site');
mkdirSync(out,{recursive:true});
const harnessList=KINDS.map(id=>({id,label:HARNESSES[id].label,multiple:!!HARNESSES[id].folder}));
const guide=(id:string)=>'site/guides/'+id+'.md';
const pages=[
 ['Start here','start','Quickstart'],
 ['','install','Install & upgrade'],
 ['','setup','Setup & settings','docs/setup.md'],
 ['','releases','Releases','CHANGELOG.md'],
 ['Workflows','teams','Agent coordination'],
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
 ['','team-help','Missing messages',guide('help')],
 ['','agent-install','Install with an agent','INSTALL.md'],
];
for(const row of pages)row[3]??=guide(row[1]);
// Keep the working tree's unreleased instructions out of the stable reference and search index.
const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024});
const stable=process.env.ROUTR_SITE_RELEASE??git('tag','--merged','HEAD','--sort=-v:refname').split('\n').find(t=>/^v\d+\.\d+\.\d+$/.test(t));
if(!stable||!/^v\d+\.\d+\.\d+$/.test(stable))throw Error('Expected a published stable release tag');
const link=(id:string)=>'/docs/'+id+'/';
const escape=(s:string)=>Bun.escapeHTML(s);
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
// The list of releases, from the file the workflow made of GitHub's release list (one release a line). It is not
// published when its highest stable release is another than the one GitHub calls latest: the installers take
// GitHub's latest, and what reads this list takes the highest version.
const listed=process.env.ROUTR_SITE_RELEASES;
if(listed){
 const index=releaseIndex((await Bun.file(listed).text()).split('\n').filter(Boolean).map(line=>JSON.parse(line)));
 const highest=index.releases.filter(r=>!r.prerelease&&!r.tag_name.includes('-')).map(r=>r.tag_name).reduce((a,b)=>a&&!newer(b.slice(1),a.slice(1))?a:b,'');
 if(highest!==stable)throw Error('The release list has '+(highest||'no stable release')+' as its highest stable release, and the latest is '+stable);
 await Bun.write(out+'/releases.json',JSON.stringify(index)+'\n');
}
function markdown(md:string,file:string){
 return Bun.markdown.html(md,{headings:{ids:true},tables:true,noHtmlBlocks:true,noHtmlSpans:true,autolinks:true})
 .replace(/href="([^"]+)"/g,(_,ref)=>{
   const repo='https://github.com/sirkirby/routr/blob/';
   if(ref.startsWith(repo+'main/docs/'))ref=ref.slice((repo+'main').length);
   if(ref.includes('://')||ref.startsWith('mailto:'))return _;
   const [path,anchor]=ref.split('#');
   const target=!path?file:path.startsWith('/')?path.slice(1):relative(root,resolve(root,dirname(file),path));
   const id=pages.find(row=>row[3]===target)?.[1]??releases.find(r=>r.file===target)?.version;
   if(id)return 'href="'+link(id)+(anchor?'#'+anchor:'')+'"';
   return 'href="'+repo+stable+'/'+target+(anchor?'#'+anchor:'')+'"';
 }).replaceAll('<table>','<div class="overflow"><table>').replaceAll('</table>','</table></div>');
}
type Page={group:string,id:string,label:string,file:string,md:string,html:string};
const notes:(Page & {date:string,title:string})[]=[];
for(const r of releases){
 // Keep the list pinned to the tag, but let reviewed corrections to published notes reach readers.
 const md=await read(r.file);
 if(!md.trim())throw Error('Empty release notes for '+r.version);
 const first=md.match(/^## (.+)$/m)?.[1]??'Release notes';
 const title=first.startsWith('Upgrading')?'Upgrade guidance and changes':first.replace(/[\x60*]/g,'');
 const html='<h1>'+r.version+'</h1><p class="releaseStamp">'+r.date+'</p><details class="changes"><summary>Changelog for this version</summary>'+markdown(r.changes,'CHANGELOG.md')+'</details>'+markdown(md,r.file);
 notes.push({group:'Releases',label:r.version,id:r.version,file:r.file,md,title,html,date:r.date});
}
const preview=new Set<string>();
const data:(Page & {edition:string})[]=[];
for(const [group,id,label,file] of pages){
 const draft=file.startsWith('site/guides/');
 const edition=preview.has(id)?'Preview · In development':(draft?'Guide · ':'Stable · ')+stable;
 const md=draft?await read(file):published(file);
 let html=markdown(md,file);
 if(id==='releases'){
  html='<h1>Releases</h1><p>Choose a version for upgrade instructions, changes and verification notes.</p>';
 }
 if(id==='setup')html=html.replace('<p>It writes <code>~/.config/routr/config.json','<h3 id="configuration-file">Configuration file</h3><p>It writes <code>~/.config/routr/config.json');
 if(id==='agent-install')html=html.replace(/<p><strong>(\d+)\. ([^<]+)\.<\/strong>/g,'<h2 id="step-$1">$1. $2</h2><p>');
 if(id==='glossary')html=html.replace('>routr</h1>','>Glossary</h1>');
 data.push({group,id,label,file,html,md,edition});
}

const downloads=releaseDownloads();
const layout=await read('site/layout.html');
const urls:string[]=[];
const anchors=new Map<string,Set<string>>();
const links:{from:string,to:string}[]=[];
function render(path:string,title:string,description:string,body:string,nav="",file="",md=""){
 const url='https://routr.build'+path;
 urls.push(url);
 let html=layout.replaceAll('@@TITLE@@',()=>escape(title)).replaceAll('@@URL@@',url)
  .replaceAll('@@DESCRIPTION@@',()=>escape(description)).replace('@@NAV@@',()=>nav)
  .replace('@@FILE@@',()=>escape(file)).replace('@@MARKDOWN@@',()=>escape(md)).replace('@@BODY@@',()=>body);
 if(path!=='/'){
  const tab=path===link('releases')||path.startsWith('/docs/v')?'releases':'start';
  html=html.replace('<body>','<body class="reading">').replace('<a href="'+link(tab)+'"','<a class="here" href="'+link(tab)+'"');
 }
 // Validate rendered links, including fragments in the tagged Markdown, before publishing.
 const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
 if(new Set(ids).size!==ids.length)throw Error('Duplicate id in '+path);
 anchors.set(path,new Set(ids));
 for(const [,to] of html.matchAll(/<a [^>]*href="([/#][^"]*)"/g))links.push({from:path,to});
 return Bun.write(out+path+'index.html',html);
}
const snapshot=await downloads;
const home=(await read('site/index.html')).replaceAll('@@STABLE@@',stable)
 .replace('@@SNAPSHOT@@',snapshot?'data-updated="'+snapshot.timestamp+'"':'hidden')
 .replace('@@TOTAL@@',snapshot?.label??'')
 .replace('@@DATE@@',snapshot?'as of '+snapshot.date:'');
await render('/','routr — Orchestrate coding agents across AI subscriptions',
 'Give one coding agent a plan. Route work across Claude Code, Codex, Grok Build, Antigravity and Kiro using available quota and your model preferences.',home);
const search:{title:string,page:string,url:string,text:string}[]=[];
const text=(html:string)=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()
 .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&amp;','&');
const releaseRows=notes.map(n=>`<a href="${link(n.id)}"><div><strong>${n.id}</strong>${n.id===stable?'<span>Latest stable</span>':''}<small>${n.date}</small></div><div>${escape(n.title)}<i data-icon="arrow"></i></div></a>`).join('');
const related=(p:{id:string,label:string}|undefined,prev:boolean)=>p?
 `<a href="${link(p.id)}"><small>${prev?'← Previous':'Next →'}</small>${escape(p.label)}</a>`:'<span></span>';
const history=data.find(p=>p.id==='releases')!;
let section='';
for(const [i,p] of [...data,...notes].entries()){
 const note='date' in p;
 if(p.group)section=p.group;
 const url=link(p.id);
 const edition=note?'Release notes':p.edition;
 const current=note?history:p;
 const nav='<button class="searchbox"><i data-icon="search"></i> Search docs <kbd>⌘ K</kbd></button>'+data.map(item=>
  `${item.group?'<strong>'+item.group+'</strong>':''}<a href="${link(item.id)}"${item===current?' class="here" aria-current="page"':''}>${escape(item.label)}</a>`).join('');
 const contents:string[]=[];
 const summary=note?p.title:text(p.html.match(/<p>([\s\S]*?)<\/p>/)?.[1]??p.label);
 if(note)search.push({title:p.id+' · '+p.title,page:'Releases',url,text:text(p.html)});
 else{
  // Index sections once at build time. The browser requests the index only when search opens.
  const parts=p.html.split(/<h([234]) id="([^"]+)">([\s\S]*?)<\/h[234]>/);
  search.push({title:p.label,page:edition,url,text:text(parts[0])});
  for(let k=1;k<parts.length;k+=4){
   search.push({title:text(parts[k+2]),page:p.label+' · '+edition,url:url+'#'+parts[k+1],text:text(parts[k+3])});
  }
 }
 for(const [,level,id,title] of p.html.matchAll(/<h([23]) id="([^"]+)">([\s\S]*?)<\/h[23]>/g)){
  contents.push(`<a class="H${level}" href="#${id}">${escape(text(title))}</a>`);
 }
 let article=p.html;
 if(p===history)article+=`<div class="filter"><i data-icon="search"></i><input type="search" aria-label="Filter releases" placeholder="Filter by version or title"><small role="status"></small></div><div id="versions">${releaseRows}</div><p id="no-results" hidden>No versions match. Try a shorter version number.</p>`;
 if(p.id==='teams')article=article.replace('</p>','</p><a class="more" href="/#teams">Try the communication examples <i data-icon="arrow"></i></a>');
 const trail=note?`<a class="back" href="${link(history.id)}">Releases</a>`:section;
 const prev=note?history:data[i-1],next=note?notes[i-data.length+1]:data[i+1];
 const body=`<div id="docs"><div class="docsgrid wrap">
 <aside aria-label="Documentation" id="sidebar">${nav}</aside>
 <div class="docbody">
 <div class="crumb"><button class="drawerbtn"><i data-icon="menu"></i> Docs</button><a href="/docs/start/">Docs</a> <span>/</span> ${trail} <span>/</span> ${escape(p.label)}<button class="source"><i data-icon="book"></i> View Markdown</button></div>
 <article class="prose"><div class="edition">${edition}</div>${article}</article>
 <div class="prevnext">${related(prev,true)+related(next,false)}</div></div>
 <aside aria-label="On this page" id="contents"${contents.length?'':' hidden'}><strong>On this page</strong>${contents.join('')}<a class="up" href="#content">Back to top ↑</a></aside>
 </div></div>`;
 await render(url,p.label+' · routr docs',summary.slice(0,200),body,nav,p.file,p.md);
}
for(const {from,to} of links){
 const [path,id]=to.split('#');
 const available=anchors.get(path||from);
 if(!available||(id&&!available.has(decodeURIComponent(id))))throw Error('Broken link on '+from+' to '+to);
}
// Allow people to type the docs root while keeping a single canonical Quickstart.
await Bun.write(out+'/docs/index.html','<!doctype html><html lang="en"><meta charset="utf-8"><title>routr docs</title><link rel="canonical" href="https://routr.build/docs/start/"><meta http-equiv="refresh" content="0; url=/docs/start/"><a href="/docs/start/">Quickstart</a></html>');
await Bun.write(out+'/search.json',JSON.stringify(search));
await Bun.write(out+'/sitemap.xml','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('\n')+'\n</urlset>');
const demo=await Bun.build({entrypoints:[resolve(root,'site/demo.js')],target:'browser',format:'iife',
 define:{registry:JSON.stringify(harnessList)}});
if(!demo.success)throw new AggregateError(demo.logs,'Could not build the homepage demo');
await Bun.write(out+'/demo.js',demo.outputs[0]);
await Bun.write(out+'/llms.txt',(await read('site/llms.txt')).replaceAll('/routr/main/','/routr/'+stable+'/'));
for(const name of ['CNAME','robots.txt','routr-social.png','site.js','site.css'])await Bun.write(out+'/'+name,Bun.file(resolve(root,'site',name)));
for(const [name,src] of Object.entries({'mark.png':'icons/mark-only/routr-mark-only-128.png','favicon.ico':'icons/favicon.ico','routr-banner.png':'routr-banner.png'})){
 await Bun.write(out+'/'+name,Bun.file(resolve(root,'assets',src)));
}
console.log('Built',urls.length,'pages for',stable,'and checked',links.length,'links');
