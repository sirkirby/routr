const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const paths={
 arrow:"M4 12h16m-6-6 6 6-6 6",left:"M20 12H4m6-6-6 6 6 6",external:"M6 18 18 6H7m11 0v11",down:"M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4",search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",menu:"M3 7h18M3 17h18",close:"m6 6 12 12M18 6 6 18",book:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",pause:"M8 5v14M16 5v14",play:"M6 4v16l13-8Z",check:"m5 12 5 5L20 6",lock:"M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3",sliders:"M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",copy:"M9 9h11v12H9zM15 6V3H4v12h2",message:"M3 4h18v13H9l-6 4zM8 9h8M8 13h5",branch:"M6 8v8m12-8c0 6-12 2-12 8M9 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",terminal:"m4 6 6 6-6 6m9-1h7",info:"M12 11v6m0-10v.3M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",github:"M9 22v-4c-4 1-4-2-6-2m12 6v-3.5c0-1-.2-1.8-1-2.4 3.3-.4 6.5-1.5 6.5-7 0-1.4-.5-2.6-1.5-3.6.2-.8.5-2.1-.2-3.5-1.6 0-3.5 1.1-4.2 1.7a13 13 0 0 0-5.2 0C8.6 3.1 6.8 2 5.2 2 4.5 3.4 4.8 4.7 5 5.5a5 5 0 0 0-1.5 3.6c0 5.5 3.2 6.6 6.5 7-.8.6-1 1.5-1 2.4"};
const icon=(n,w=18)=>`<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${n==='pause'?3:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[n]}"/></svg>`;
$$('[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon,i.classList.contains('git')?22:18));
const harnesses=['Claude Code','Codex','Grok Build','Antigravity','Kiro'];
const colors=['#ff956a','#72d5ff','#ebf0f7','#79a1ff','#ba9aff'];
function glyph(n){
return [
 Array.from({length:12},(_,i)=>`<path transform="rotate(${i*30} 16 16)" d="M14.2 16 14.9 ${i%2?1:3} 18 2 17.6 16Z" fill="currentColor"/>`).join(''),
 '<path d="M15 2Q16 1.5 18 2.6l10 6q1 .7 1 2v11q0 1.4-1.7 2.4L17 30q-1 .6-2.5-.1l-10-6Q3 23 3 21V10q0-1 1.6-2Z" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="m9.5 12 4 4-4 4M16 20h6" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" fill="none"/>',
 '<path fill="currentColor" d="M2 30 28 2l-7 12ZM7 23a12 12 0 0 1 14-18l-2 3A9 9 0 0 0 9 20ZM25 9a12 12 0 0 1-14 18l2-3a9 9 0 0 0 10-12Z"/>',
 '<path d="M2 25Q8 24 12 10Q16-2 20 10Q24 24 30 25" stroke="currentColor" stroke-width="4.3" stroke-linecap="round" fill="none"/>',
 '<path d="M4 27V15a12 12 0 0 1 24 0v12l-6-3-6 4-6-4Z" fill="currentColor"/><path d="M13 13v4m7-4v4" stroke="#0c1627" stroke-width="3.4" stroke-linecap="round"/>'
][n]}
const logo=(n,size=26)=>`<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 32 32" color="${colors[n]}">${glyph(n)}</svg>`;
$('#brands').innerHTML=harnesses.map((h,i)=>`<span>${logo(i,28)}${h}</span>`).join('');
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const steps=[
 ['Route','Claude Code assigns the export fix to Codex and tests to Kiro.'],
 ['Ask','Codex asks about retries. Claude Code confirms one shared deadline.'],
 ['Share','With the lead’s permission, Codex tells Kiro how to reproduce the bug.'],
 ['Delegate','Each worker can ask its own subagents to check a detail.'],
 ['Verify','Both workers report back. The lead runs the regression test.']
];
let step=0, playing=!reduced, timer;
const currentVariant=()=>['A','B','C'].includes(new URL(location.href).searchParams.get('variant'))?new URL(location.href).searchParams.get('variant'):'A';
function circuit(){
const port=(x,y,i,name)=>`<g transform="translate(${x},${y})" color="${colors[i]}">
<rect x="-37" y="-37" width="74" height="74" rx="19" fill="#07121e" stroke="currentColor" stroke-opacity=".25"/>
<rect x="-32" y="-32" width="64" height="64" rx="15" fill="url(#node)" stroke="currentColor" stroke-opacity=".78"/>
<rect x="-30" y="-30" width="60" height="60" rx="14" fill="currentColor" opacity=".055"/>
<g transform="translate(-19 -19) scale(1.19)">${glyph(i)}</g>
<text y="62" class="nname">${name}</text></g>`;
const trace=(d,k,c)=>`<g class="trace ${k}" color="${c}"><path d="${d}" stroke="currentColor" stroke-opacity=".26" stroke-width="2"/><path class="light" d="${d}" stroke="currentColor" stroke-width="2"/>
<path class="spark" d="${d}" pathLength="100" stroke="#ecffff" stroke-width="3.3" stroke-dasharray="5 95"/></g>`;
const sub=(y,c)=>[-1,1].map(sign=>`${trace('M501 '+y+'H527Q543 '+y+' 543 '+(y+15*sign)+'Q543 '+(y+28*sign)+' 558 '+(y+28*sign)+'H580','native',c)}
<g transform="translate(599,${y+28*sign})" color="${c}"><circle r="18" stroke="currentColor" stroke-opacity=".67" fill="#0e2034"/><path d="m-7 -5 5 5-5 5M1 5h6" stroke="currentColor" stroke-linecap="round" stroke-width="2.3"/></g>`).join('');
const pins=[0,90,180,270].map(a=>`<g transform="rotate(${a})">${Array.from({length:9},(_,i)=>`<path d="M${i*11-44} -60v-10" stroke="#589da7" stroke-width="5" stroke-linecap="round"/><path d="M${i*11-44} -62v-6" stroke="#bcfff9" stroke-width="2" stroke-linecap="round"/>`).join('')}</g>`).join('');
return `<svg class="circuit" viewBox="0 0 660 351" role="img" aria-label="Claude Code leads a team with Codex and Kiro workers. Each worker branches to native subagents. Tasks travel out and questions and results travel back. With permission, workers can exchange notes.">
<defs>
<linearGradient id="node" x2="0.2" y2="1"><stop stop-color="#25405b"/><stop offset=".69" stop-color="#0a1829"/><stop offset="1" stop-color="#0d1d32"/></linearGradient>
<linearGradient id="rim" x2=".35" y2="1"><stop stop-color="#bafaf0"/><stop offset=".38" stop-color="#43c9c8"/><stop offset=".74" stop-color="#086a83"/><stop offset="1" stop-color="#80f9e6"/></linearGradient>
<radialGradient id="aura"><stop stop-color="#45ffdb" stop-opacity=".34"/><stop offset="1" stop-color="#00cfff" stop-opacity="0"/></radialGradient>
</defs>
<g fill="none" stroke-linecap="round">
<circle cx="263" cy="176" r="174" fill="url(#aura)"/>
<g stroke="#50849a" stroke-opacity=".32" stroke-width="1.2">
${[1,-1].map(sign=>`<g transform="translate(263 176) scale(1 ${sign})"><path d="M-44-60V-93q0-12-12-12h-45l-24-24h-25m128 68v-71m44 71v-35l31-31h41m-138 56v-12h-36l-18-18M44-70v-7l28-28h11M-60-35h-40l-28-28h-29M-60-45h-25l-28-28h-13"/>${[[-150,-129],[-22,-132],[94,-127],[-157,-63],[83,-105]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="3.1" fill="#40718b"/>`).join('')}</g>`).join('')}
</g>
${trace('M113 166H203','out leadwire','#62f1da')}${trace('M203 186H113','back','#ffb389')}
${trace('M324 153C380 153 357 87 426 87','out worker1','#64d9ff')}
${trace('M426 100C372 100 392 166 324 166','back answer','#ffb389')}
${trace('M324 199C380 199 357 265 426 265','out worker2','#b599ff')}
${trace('M426 252C372 252 392 186 324 186','back report','#b599ff')}
<g class="peer">${trace('M496 109C562 153 562 198 496 242','note','#78f6dc')}
<rect x="527" y="161" width="37" height="30" rx="8" fill="#77f0da"/><path d="M535 170h21v13h-21ZM535 170l10.5 8 10.5-8" stroke="#152d38" stroke-width="2" stroke-linejoin="round"/></g>
${sub(93,colors[1])}${sub(259,colors[4])}
${port(76,176,0,'Claude Code')}${port(463,93,1,'Codex')}${port(463,259,4,'Kiro')}
<g class="roles"><text x="76" y="113">LEAD</text><text x="463" y="30">WORKERS</text><text x="594" y="30">SUBAGENTS</text></g>
<g transform="translate(263,176)">${pins}
<rect x="-61" y="-60" width="122" height="126" rx="24" fill="#07131c" stroke="#327c85" stroke-width="2"/>
<rect x="-61" y="-61" width="122" height="122" rx="23" fill="url(#node)" stroke="url(#rim)" stroke-width="2.4" class="chip"/>
<rect x="-54" y="-54" width="108" height="108" rx="18" stroke="#6ce8e1" stroke-opacity=".44"/>
<circle cx="-41" cy="-40" r="3" fill="#75ffe1"/>
<text y="10" class="chipname">rout<tspan fill="#71f5dc">r</tspan></text>
</g>
<g class="bubble" transform="translate(371 137)"><rect x="-18" y="-15" width="36" height="30" rx="10" fill="#ffc398"/><path d="M4 10v11l10-9" fill="#ffc398"/><text y="7" fill="#271413" font-size="20" font-weight="800">?</text></g>
</g></svg>`}
const badge=`<a class="badge" href="#teams"><b>v1.0</b> Meet local teams ${icon('arrow',15)}</a>`;
const calls=`<div class="calls"><a class="cta" href="#install">${icon('down')} Install routr</a><a class="secondary" href="#docs/start">${icon('book')} Read the docs</a></div><div class="os">macOS <b>·</b> Linux <b>·</b> Windows</div>`;
const demo=()=>`<div class="demo"><div class="board">${circuit()}</div><div class="playback"><div class="track">${steps.map(([s],i)=>`<button data-step="${i}">${s}</button>`).join('')}<button id="play"></button></div><div class="caption"></div></div></div>`;
const aCopy=`<div class="leadcopy">${badge}<h1>One lead agent.<br><em>Every subscription.</em></h1><p>Give your coding agent a plan. routr helps it choose the right account for each task, answer workers’ questions and verify the result.</p>${calls}</div>`;
function VariantA(){return aCopy+demo()}
function VariantB(){return `<div class="btitle">${badge}<h1>Watch one task <em>move through a team.</em></h1><p>Follow a nightly export fix from the first handoff to a passing test.</p></div><div class="walk"><div class="walksteps">${steps.map(([s,t],i)=>`<button data-step="${i}"><span>0${i+1}</span><strong>${s}</strong><small>${t}</small></button>`).join('')}</div><div class="demowide"><div class="board">${circuit()}</div><div class="walkfoot"><button id="play"></button> Example · Nightly export <a class="more" href="#install">Install routr ${icon('arrow')}</a></div></div></div>`}
function VariantC(){return `<div class="termintro">${badge}<h1>Give your agent <em>a team.</em></h1><p>Your plan, split across the coding subscriptions you already use.</p></div><div class="shell panel"><div class="panelhead"><span>${icon('terminal')} Example session</span><button id="play"></button></div><div class="log"><strong><b>❯</b> Use routr to fix the nightly export timeout and verify the fix.</strong>${steps.map(([s,t],i)=>`<button data-step="${i}"><b>${['↗','?','⇄','⑂','✓'][i]} ${s}</b><span>${t}</span></button>`).join('')}</div></div>${calls}<div class="undergraph"><div><div class="eyebrow">Under the hood</div><h2>One connected<br><em>workflow.</em></h2></div><div class="board">${circuit()}</div></div>`}
function renderHero(){
 const v=currentVariant();$('#hero').className='wrap '+v;$('#hero').innerHTML=({A:VariantA,B:VariantB,C:VariantC})[v]();
 $$('[data-step]').forEach(b=>b.onclick=()=>{playing=false;showStep(+b.dataset.step)});
 $('#play').onclick=()=>{playing=!playing;showStep(step)};
 showStep(step);
}
function showStep(i){
 step=i; clearTimeout(timer);
 const el=$('#hero');el.dataset.scene=step;el.classList.toggle('paused',!playing);
 $$('[data-step]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.step===step));
 $('#play').innerHTML=icon(playing?'pause':'play',16);$('#play').setAttribute('aria-label',playing?'Pause example':'Play example');
 if($('.caption'))$('.caption').textContent=steps[i][1];
 if(playing)timer=setTimeout(()=>{if(!document.hidden&&$('#hero').getBoundingClientRect().bottom>0&&!$('#landing').hidden)showStep((step+1)%steps.length);else showStep(step)},5400);
}
renderHero();
document.onvisibilitychange=()=>showStep(step);
const press=(list,i)=>list.forEach((b,j)=>b.setAttribute('aria-pressed',i===j));
const levels=[
 ['Set the export timeout to 30 seconds.', 'Basic','GPT-6 Luna · low','Haiku'],
 ['Find and fix the nightly export timeout.', 'Standard','GPT-6 Luna · medium','Sonnet · medium'],
 ['Prevent data loss when exports retry.', 'Strong','GPT-6.1 Sol · high','Opus · high']
];
let level=1, reserve=false;
function drawLab(){
 const [task,work,codex,claude]=levels[level], alt=$('#pick').selectedIndex, selected=alt?2:+reserve;
 const items=[['Codex 1',reserve?0:68],['Codex 2',42],['Claude Code',24]];
 press($$('.lab .options button'),level);$('#brief').innerHTML=`<b>❯</b> ${task}`;
 $('#balances').innerHTML=items.map(([name,value],i)=>`<div class="balance ${i===selected?'chosen':''}">${logo(i===2?0:1,20)}<strong>${name}</strong><div><i style="width:${value}%"></i></div><small>${value?value+'% usable':'At reserve'}</small></div>`).join('');
 $('#reserve').setAttribute('aria-checked',reserve);
 $('#result').innerHTML=`<span>${icon('arrow')} ${items[selected][0]}</span><small>${work} · ${alt?claude:codex}</small>`;
}
$$('.lab .options button').forEach((b,i)=>b.onclick=()=>{level=i;drawLab()});
$('#pick').onchange=drawLab;$('#reserve').onclick=()=>{reserve=!reserve;drawLab()};drawLab();
const chats=[
 ['Worker and lead','Clarify a decision mid-task.','Worker question','Codex','Fix worker','Should retries share the original 30-second limit?','Claude Code','Lead','Yes. Keep one deadline across all attempts.','A worker can ask with <code>routr ask</code>. The lead’s <code>routr wait</code> returns a question ID. The lead reads and replies.'],
 ['Two workers','Share a finding with permission.','Peer note','Codex','Fix worker','The slow response fixture reproduces the timeout.','Kiro','Test worker','I’ll use it for the retry test.','The lead allows this pair to exchange notes and can inspect the conversation. Decisions still go to the lead.'],
 ['Two leads','Coordinate across worktrees.','Lead to lead','Claude Code','Lead · export-fix','I’m changing the retry loop. Are you touching it too?','Codex','Lead · api-cleanup','Only the caller. I’ll leave the loop to you.','Fresh participating leads share a local Git project. Idle leads get a notice at their next prompt. A separate clone stays separate.'],
 ['Native subagents','Delegate inside a harness.','Inside Codex','Codex','Fix worker','Check where the retry counter resets.','Subagent','Same Codex session','The counter resets after each reconnect.','The parent sizes a check with <code>routr subagent</code> and uses its own harness to spawn it. The subagent shares its subscription and team identity. <a href="#docs/agents">See harness support →</a>']
];
$('#channels').innerHTML=chats.map(([name,desc],i)=>`<button>${icon(['message','branch','message','terminal'][i],21)}<span><strong>${name}</strong><small>${desc}</small></span>${icon('arrow')}</button>`).join('');
function chat(i){
 press($$('#channels button'),i);
 const [,,title,a,ar,q,b,br,r,note]=chats[i];
 const row=(name,role,message)=>`<div class="speaker"><div>${name==='Subagent'?icon('terminal',22):logo(harnesses.indexOf(name),24)}</div><div><strong>${name}</strong> <small>${role}</small><p>${message}</p></div></div>`;
 $('#chat').innerHTML=`<div class="panelhead"><span>${icon(i===3?'branch':'message')} ${title}</span><small>Example</small></div>${row(a,ar,q)}${row(b,br,r)}<div class="explain">${note}</div>`;
}
$$('#channels button').forEach((b,i)=>b.onclick=()=>chat(i));chat(0);
function review(done){
 $('#review').innerHTML=`<div class="checkrow">${icon('check')}<div><b>Retry logic updated</b><p>All attempts now share one deadline.</p></div></div><div class="checkrow ${!done?'pending':''}">${icon(done?'check':'info')}<div><b>${done?'Regression verified':'Missing regression test'}</b><p>${done?'The lead reproduced the failure on the old code and confirmed the fix.':'The first report covers the happy path. The lead asks for a retry case.'}</p></div></div><button class="more">${done?'Replay review':'See the follow-up'} ${icon(done?'left':'arrow')}</button>`;
 $('#review button').onclick=()=>review(!done);
}review(false);
const commands=['curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh','irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex','routr update'];
function install(i){
 press($$('.installtabs button'),i);
 const intro=i===2?'Once 1.0 is available, update the binary and skills. Your settings carry over. The updater leaves team registration to you.':'Start with one supported coding CLI installed and signed in. The installer adds the binary and skills, then opens guided setup in an interactive terminal.';
 $('#installinfo').innerHTML=`<p>${intro}</p><div class="codebox"><code>${commands[i]}</code><button aria-label="Copy command" class="copy">${icon('copy')}</button></div>
 <p>${i===2?'Run <code>routr setup</code>, choose <b>Local teams</b>, review and save.':'First and full setup can add hooks and a user MCP server to enabled, signed-in default Claude Code and Codex accounts. Choose <b>Skip teams this time</b> to defer. Keys are saved when entered.'} In Codex, review <code>/hooks</code> and decide whether to trust the commands. Start fresh sessions.</p>
 <a class="more" href="#docs/${i===2?'release':'install'}">${i===2?'Read upgrade notes':'Full installation guide'} ${icon('arrow')}</a>`;
}
$$('.installtabs button').forEach((b,i)=>b.onclick=()=>install(i));install(navigator.platform.startsWith('Win')?1:0);
document.addEventListener('click',async e=>{
 const b=e.target.closest('.copy');if(!b)return;
 const code=b.parentElement.querySelector('code');
 try{await navigator.clipboard.writeText(code.textContent.trim());b.innerHTML=icon('check');b.title='Copied'}catch{window.getSelection().selectAllChildren(code);b.textContent='Selected'}
 setTimeout(()=>{b.innerHTML=icon('copy');b.title='Copy'},1600)
});
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const finder=$('#finder'), drawer=$('#drawer'), input=$('#finder input');
const link=(p)=>'#docs/'+p.id;
const searchButton=`<button class="searchbox">${icon('search',17)} Search docs <kbd>⌘ K</kbd></button>`;
const nav=searchButton+pages.map(p=>`${p.group?'<strong>'+p.group+'</strong>':''}<a href="${link(p)}">${p.label}</a>`).join('');
$('#sidebar').innerHTML=nav;$('#drawer>div:last-child').innerHTML=nav;
let searchIndex;
function getIndex(){
 if(searchIndex)return searchIndex;
 searchIndex=[];
 for(const p of pages){
  const d=document.createElement('div');d.innerHTML=p.html;
  let chunk={title:p.label,url:link(p),page:p.label,text:''};searchIndex.push(chunk);
  for(const el of d.children){
   if(el.matches('h2,h3,h4')&&el.id){
    chunk={title:el.textContent,url:link(p)+'/'+el.id,page:p.label,text:''};searchIndex.push(chunk);
   }else chunk.text+=' '+el.textContent;
  }
 }
 return searchIndex
}
function results(){
 const q=input.value.toLowerCase().trim(), words=q.split(/\s+/);
 const matches=!q?['start','teams','agents','help','commands'].map(k=>getIndex().find(m=>m.url==='#docs/'+k)):getIndex().map(m=>{
 const title=m.title.toLowerCase(),body=m.text.toLowerCase(),terms=title+' '+body;
 if(!words.every(w=>terms.includes(w)))return null;
 return {...m,score:(title.includes(q)?60:0)+(body.includes(q)?12:0)+words.filter(w=>title.includes(w)).length*5};
 }).filter(Boolean).sort((a,b)=>b.score-a.score).slice(0,24);
 $('#hits').innerHTML='<small>'+(q?'Search results':'Start here')+'</small>'+matches.map(m=>{
 const t=m.text.trim().replace(/\s+/g,' '),i=t.toLowerCase().indexOf(q), j=Math.max(0,i-35);
 return `<a href="${m.url}"><strong>${escape(m.title)}</strong> ${m.page===m.title?'':'<small>'+m.page+'</small>'}<span>${j?'…':''}${escape(t.slice(j,j+118))}${t.length>j+118?'…':''}</span></a>`;
 }).join('')+(matches.length?'':'<p>No matching sections. Try “team status” or “reserve”.</p>');
 $('#hits').scrollTop=0;
}
function search(){drawer.close();input.value='';results();finder.showModal();input.focus()}
input.oninput=results;
for(const d of [finder,drawer])d.onclick=e=>{if(e.target===d||e.target.closest('[data-close],a'))d.close()};
document.addEventListener('keydown',e=>{
 if(e.key==='Escape') toggleNav(false);
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search();return}
 if(!finder.open)return;
 const list=[input,...$$('#hits a')],i=list.indexOf(document.activeElement);
 if(e.key==='Enter'&&i===0&&list[1])list[1].click();
 if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();list[(i+(e.key==='ArrowUp'?-1:1)+list.length)%list.length].focus()}
});
const menu=$('.mobile');
function toggleNav(on){menu.setAttribute('aria-expanded',on);$('#nav').classList.toggle('open',on);menu.innerHTML=icon(on?'close':'menu')}
menu.onclick=()=>toggleNav(!$('#nav').classList.contains('open'));
document.addEventListener('click',e=>{
 if(!e.composedPath().includes(menu)&&menu.getAttribute('aria-expanded')==='true')toggleNav(false);
 if(e.target.closest('.search,.searchbox'))search();
 if(e.target.closest('.drawerbtn'))drawer.showModal();
 const a=e.target.closest('a');if(a&&a.hash&&a.hash===location.hash)requestAnimationFrame(route)
});
let rendered='',headings=[];
function route(){
 const [part='home',id,anchor]=location.hash.slice(1).split('/'), docs=part==='docs';
 document.body.classList.toggle('reading',docs); $('#landing').hidden=docs;$('#docs').hidden=!docs;
 $$('#nav a').forEach(a=>a.classList.toggle('here',docs?(id==='release'?a.hash==='#docs/release':a.hash==='#docs/start'):a.hash==='#'+part));
 if(!docs){
 document.title='routr · One lead agent. Every subscription.';const target=part&&document.getElementById(part);
 if(target)target.scrollIntoView();else window.scrollTo(0,0);return
 }
 const page=pages.find(p=>p.id===id)||pages[0],index=pages.indexOf(page);
 document.title=page.label+' · routr docs';
 if(rendered!==page.id){
 rendered=page.id;
 const group=pages.slice(0,index+1).reverse().find(p=>p.group).group;
 $('.crumb').innerHTML=`<button class="drawerbtn">${icon('menu')} Docs</button><a href="#docs/start">Docs</a> <span>/</span> ${group} <span>/</span> ${page.label}`;
 const article=$('.prose');article.innerHTML=page.html;
 article.querySelectorAll('pre').forEach(p=>p.insertAdjacentHTML('beforeend',`<button class="copy" aria-label="Copy code">${icon('copy')}</button>`));
 headings=$$('.prose h2,.prose h3').filter(h=>h.id);
 $('#contents').innerHTML='<strong>On this page</strong>'+headings.map(h=>`<a class="${h.tagName}" href="${link(page)}/${h.id}">${escape(h.textContent)}</a>`).join('')+`<a class="up" href="${link(page)}">Back to top ↑</a>`;
 const related=(p,prev)=>p?`<a href="${link(p)}"><small>${prev?'← Previous':'Next →'}</small>${p.label}</a>`:'<span></span>';
 $('.prevnext').innerHTML=related(pages[index-1],true)+related(pages[index+1],false);
 $$('#sidebar a,#drawer a').forEach(a=>a.classList.toggle('here',a.hash===link(page)));
 const active=$('#sidebar .here');if(active)$('#sidebar').scrollTop=Math.max(0,active.offsetTop-350);
 }
 const dest=anchor&&document.getElementById(decodeURIComponent(anchor));if(dest)dest.scrollIntoView();else window.scrollTo(0,0);
 updateContents();
}
function updateContents(){
 if($('#docs').hidden)return;
 const i=headings.findLastIndex(h=>h.getBoundingClientRect().top<=125);
 const nav=$$('#contents a');if(nav[i]?.classList.contains('current'))return;
 nav.forEach((a,j)=>a.classList.toggle('current',j===i));
 if(nav[i])$('#contents').scrollTop=Math.max(0,nav[i].offsetTop-260);
}
addEventListener('scroll',updateContents,{passive:true});addEventListener('hashchange',route);
route();
/*SWITCH*/
