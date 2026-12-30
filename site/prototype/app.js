const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const paths={
 system:'M3 4h18v12H3zM12 16v4M8 20h8',chevron:'m6 9 6 6 6-6',
 light:'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5',
 dark:'M20.8 13A9 9 0 0 1 11 3.2 9 9 0 1 0 20.8 13Z',
 arrow:"M4 12h16m-6-6 6 6-6 6",left:"M20 12H4m6-6-6 6 6 6",external:"M6 18 18 6H7m11 0v11",down:"M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4",search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",menu:"M3 7h18M3 17h18",close:"m6 6 12 12M18 6 6 18",book:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",pause:"M8 5v14M16 5v14",play:"M6 4v16l13-8Z",check:"m5 12 5 5L20 6",lock:"M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3",sliders:"M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",copy:"M9 9h11v12H9zM15 6V3H4v12h2",message:"M3 4h18v13H9l-6 4zM8 9h8M8 13h5",branch:"M6 8v8m12-8c0 6-12 2-12 8M9 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",terminal:"m4 6 6 6-6 6m9-1h7",info:"M12 11v6m0-10v.3M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",github:"M9 22v-4c-4 1-4-2-6-2m12 6v-3.5c0-1-.2-1.8-1-2.4 3.3-.4 6.5-1.5 6.5-7 0-1.4-.5-2.6-1.5-3.6.2-.8.5-2.1-.2-3.5-1.6 0-3.5 1.1-4.2 1.7a13 13 0 0 0-5.2 0C8.6 3.1 6.8 2 5.2 2 4.5 3.4 4.8 4.7 5 5.5a5 5 0 0 0-1.5 3.6c0 5.5 3.2 6.6 6.5 7-.8.6-1 1.5-1 2.4"};
const icon=(n,w=18)=>`<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${n==='pause'?3:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[n]}"/></svg>`;
$$('[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon,i.classList.contains('git')?22:18));
const appearance=$('.appearance'),summary=$('.appearance summary');
function reflectAppearance(){
 const choice=document.documentElement.dataset.theme||'system';
 $('#modeIcon').innerHTML=icon(choice,19);
 const label='Appearance · '+choice[0].toUpperCase()+choice.slice(1);
 summary.title=label;summary.setAttribute('aria-label',label);
 $$('[data-choice]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.choice===choice));
}
function closeAppearance(){appearance.open=false;summary.focus({preventScroll:true})}
appearance.addEventListener('click',e=>{
 const choice=e.target.closest('[data-choice]')?.dataset.choice;
 if(!choice)return;
 applyAppearance(choice);
 try{
  if(choice==='system')localStorage.removeItem(appearanceKey);
  else localStorage.setItem(appearanceKey,choice);
 }catch{/* The selection still applies in this tab. */}
 reflectAppearance();closeAppearance();
});
appearance.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&appearance.open){e.preventDefault();closeAppearance();return}
 if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
 e.preventDefault();
 appearance.open=true;
 const items=$$('[data-choice]'),index=items.indexOf(document.activeElement);
 const next=e.key==='ArrowDown'?index+1:(index<=0?items.length-1:index-1);
 items[next%items.length].focus();
});
for(const type of ['click','focusin'])document.addEventListener(type,e=>{
 if(appearance.open&&!appearance.contains(e.target))appearance.open=false;
});
window.addEventListener('storage',e=>{
 if((e.key===appearanceKey||e.key===null)&&e.storageArea===localStorage){
  applyAppearance(e.newValue);reflectAppearance();
 }
});
reflectAppearance();
const colors={claude:'#ff956a',codex:'#72d5ff',grok:'#c9b6ff',agy:'#79a1ff',kiro:'#ba9aff'};
const glyphs={
 claude:Array.from({length:12},(_,i)=>`<path transform="rotate(${i*30} 16 16)" d="M14.2 16 14.9 ${i%2?1:3} 18 2 17.6 16Z" fill="currentColor"/>`).join(''),
 codex:'<path d="M15 2Q16 1.5 18 2.6l10 6q1 .7 1 2v11q0 1.4-1.7 2.4L17 30q-1 .6-2.5-.1l-10-6Q3 23 3 21V10q0-1 1.6-2Z" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="m9.5 12 4 4-4 4M16 20h6" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" fill="none"/>',
 grok:'<path fill="currentColor" d="M2 30 28 2l-7 12ZM7 23a12 12 0 0 1 14-18l-2 3A9 9 0 0 0 9 20ZM25 9a12 12 0 0 1-14 18l2-3a9 9 0 0 0 10-12Z"/>',
 agy:'<path d="M2 25Q8 24 12 10Q16-2 20 10Q24 24 30 25" stroke="currentColor" stroke-width="4.3" stroke-linecap="round" fill="none"/>',
 kiro:'<path d="M4 27V15a12 12 0 0 1 24 0v12l-6-3-6 4-6-4Z" fill="currentColor"/><path d="M13 13v4m7-4v4" stroke="var(--kiro-eyes)" stroke-width="3.4" stroke-linecap="round"/>'
};
const glyph=n=>glyphs[n]??'<path d="m6 8 8 8-8 8m10 0h10" stroke="currentColor" fill="none" stroke-width="3"/>';
const logo=(n,size=26)=>`<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 32 32" class="harness h-${n}">${glyph(n)}</svg>`;
$('#brands').innerHTML=registry.map(h=>`<span>${logo(h.id,28)}${h.label}</span>`).join('');
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const steps=[
 ['Route','Claude Code assigns the export fix to Codex and tests to Grok Build.'],
 ['Ask','Codex asks about retries. Claude Code confirms one shared deadline.'],
 ['Share','With the lead’s permission, Codex tells Grok Build how to reproduce the bug.'],
 ['Delegate','Workers can delegate smaller checks where the harness supports it.'],
 ['Verify','Both workers report back. The lead runs the regression test.']
];
let step=0, playing=!reduced, timer;
function circuit(){
const port=(x,y,i,name)=>`<g transform="translate(${x},${y})" color="${colors[i]}">
<rect x="-37" y="-37" width="74" height="74" rx="19" fill="#07121e" stroke="currentColor" stroke-opacity=".25"/>
<rect x="-32" y="-32" width="64" height="64" rx="15" fill="url(#node)" stroke="currentColor" stroke-opacity=".78"/>
<rect x="-30" y="-30" width="60" height="60" rx="14" fill="currentColor" opacity=".055"/>
<g transform="translate(-19 -19) scale(1.19)">${glyph(i)}</g>
<text y="62" class="nname">${name}</text></g>`;
const trace=(d,k,c)=>`<g class="trace ${k}" color="${c}"><path d="${d}" stroke="currentColor" stroke-opacity=".26" stroke-width="2"/><path class="light" d="${d}" stroke="currentColor" stroke-width="2"/>
<path class="spark" d="${d}" pathLength="100" stroke="#ecffff" stroke-width="3.3" stroke-dasharray="5 95"/></g>`;
const sub=(y,c)=>[-1,1].map(sign=>`${trace('M501 '+y+'H527Q543 '+y+' 543 '+(y+15*sign)+'Q543 '+(y+28*sign)+' 558 '+(y+28*sign)+'H580',c===colors.grok?'native violet':'native',c)}
<g transform="translate(599,${y+28*sign})" color="${c}"><circle r="18" stroke="currentColor" stroke-opacity=".67" fill="#0e2034"/><path d="m-7 -5 5 5-5 5M1 5h6" stroke="currentColor" stroke-linecap="round" stroke-width="2.3"/></g>`).join('');
const pins=[0,90,180,270].map(a=>`<g transform="rotate(${a})">${Array.from({length:9},(_,i)=>`<path d="M${i*11-44} -60v-10" stroke="#589da7" stroke-width="5" stroke-linecap="round"/><path d="M${i*11-44} -62v-6" stroke="#bcfff9" stroke-width="2" stroke-linecap="round"/>`).join('')}</g>`).join('');
return `<svg class="circuit" viewBox="0 0 660 351" role="img" aria-label="Claude Code leads a team with Codex and Grok Build workers. The branches illustrate native subagents where available. Tasks travel out and questions and results travel back. With permission, workers can exchange notes.">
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
${sub(93,colors.codex)}${sub(259,colors.grok)}
${port(76,176,'claude','Claude Code')}${port(463,93,'codex','Codex')}${port(463,259,'grok','Grok Build')}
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
const badge=`<a class="badge" href="#teams"><b>${icon('branch',14)}</b> Explore local teams ${icon('arrow',15)}</a>`;
const calls=`<div class="calls"><a class="cta" href="#install">${icon('down')} Install routr</a><a class="secondary" href="#docs/start">${icon('book')} Read the docs</a></div><div class="os">macOS <b>·</b> Linux <b>·</b> Windows</div>`;
const demo=()=>`<div class="demo"><div class="board">${circuit()}</div><div class="playback"><div class="track">${steps.map(([s],i)=>`<button data-step="${i}">${s}</button>`).join('')}<button id="play"></button></div><div class="caption"></div></div></div>`;
const aCopy=`<div class="leadcopy">${badge}<h1>One lead agent.<br><em>Every subscription.</em></h1><p>Give your coding agent a plan. routr helps it choose the right account for each task, steer workers as they go and verify the result.</p>${calls}</div>`;
function renderHero(){
 $('#hero').innerHTML=aCopy+demo();
 $$('[data-step]').forEach(b=>b.onclick=()=>{playing=false;showStep(+b.dataset.step)});
 $('#play').onclick=()=>{playing=!playing;showStep(step)};
 showStep(step);
}
function showStep(i){
 step=i; clearTimeout(timer);
 const el=$('#hero');el.dataset.scene=step;el.classList.toggle('paused',!playing);
 $$('[data-step]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.step===step));
 $('#play').innerHTML=icon(playing?'pause':'play',16);$('#play').setAttribute('aria-label',playing?'Pause example':'Play example');
 $('.caption').textContent=steps[i][1];
 if(playing)timer=setTimeout(()=>{if(!document.hidden&&$('#hero').getBoundingClientRect().bottom>0&&!$('#landing').hidden)showStep((step+1)%steps.length);else showStep(step)},5400);
}
renderHero();
document.onvisibilitychange=()=>showStep(step);
const press=(list,i)=>list.forEach((b,j)=>b.setAttribute('aria-pressed',i===j));
const levels=['Basic','Standard','Strong'];
// Illustrative briefs and plan readings. The lead can reassess a brief without changing Jev’s original reading.
const briefs=[
 ['Update the export labels in all five locales using the <mark>approved translations</mark>.','The wording and files are specified. The worker can follow an exact list.'],
 ['<mark>Find out why</mark> the nightly export times out and add a regression test.','The worker needs to investigate the failure and choose a fix.'],
 ['Prevent <mark>silent data loss</mark> when two export retries run at the same time.','A race can lose records without an error. A shallow fix would be hard to spot.']
];
// All sample subscriptions are signed in, with known room after reserves and the same use.
// Sample presets run Basic to Strong. Menus show Strong first, with optional alternatives in each tier.
// These display labels never enter account ranking or a harness command.
const examples={
 codex:{room:[68,49],max:2,models:['Luna · low','Sol · medium','Astra · high']},
 agy:{room:[78],max:1,models:['Helium · low','Neon · medium','Carbon · high']},
 grok:{room:[44],max:2,models:['Grok · low','Grok · medium','Grok · high'],extra:{strong:'Claude Opus',standard:'Claude Sonnet'}},
 kiro:{room:[86],max:0,models:Array(3).fill('Auto · multi-model')},
 claude:{room:[32],max:2,models:['Haiku','Sonnet · medium','Opus · high'],extra:{strong:'Fable'}}
};
function modelChoices(id){
 const {models=[],extra={}}=examples[id]??{};
 const [basic,standard,strong]=models;
 return [...new Set([extra.strong,strong,extra.standard,standard,extra.basic,basic].filter(Boolean))];
}
const order=Object.keys(examples);
const workers=[...registry].sort((a,b)=>(order.indexOf(a.id)+1||99)-(order.indexOf(b.id)+1||99));
const leads=registry.filter(h=>h.lead);
const labels=list=>new Intl.ListFormat('en').format(list.map(h=>h.label));
$('#leadNames').textContent=labels(leads);
function sampleAccounts(){
 return workers.flatMap(h=>{
  const {room,max,models}=examples[h.id]??{room:[33],max:1,models:Array(3).fill('Lead chooses')};
  return room.slice(0,h.multiple?2:1).map((value,i)=>({
   id:h.id,name:h.label+(h.multiple&&room.length>1?' '+(i+1):''),value,max,models:[...models]
  }));
 }).sort((a,b)=>b.value-a.value);
}
let accounts=sampleAccounts(),brief=2,level=2,reserve=false,override=null,modelOverride=null,accepted=false;
const lab=$('.lab'),rows=$('#balances'),accept=$('#accept');
const capacity=a=>reserve&&a.name==='Codex 1'?0:a.value;
const fits=(a,l)=>a.max>=l&&capacity(a)>0;
rows.innerHTML=accounts.map((a,i)=>`<button class="candidate" style="--row:${i}" aria-pressed="false">
 ${logo(a.id,22)}<strong>${a.name}</strong><div class="gauge"><i></i></div><small class="room"></small><small class="cap"></small><span class="place"></span></button>`).join('');
const rowButtons=$$('.candidate');
function routeWires(){
 const svg=$('#traces'),bounds=svg.getBoundingClientRect();
 if(!bounds.width||!bounds.height)return;
 const point=(node,side)=>{
  const rect=node.getBoundingClientRect();
  return [rect[side]-bounds.left,rect.y+rect.height/2-bounds.y];
 };
 const stacked=matchMedia('(max-width:860px)').matches;
 const start=point($('#sizer'),'right'),finish=point($('#outcome'),'left');
 const line=([x,y],[u,v],kind)=>{
  const side=kind.includes('final')?1:-1;
  const dx=side*Math.min(11,bounds.width*.024);
  const d=stacked?`M${x} ${y} q${-dx} 0 ${-dx} 9 V${v-9} q0 9 ${dx} 9`:`M${x} ${y} C${x+(u-x)*.58} ${y} ${u-(u-x)*.58} ${v} ${u} ${v}`;
  return `<path class="${kind}" d="${d}"/>${kind==='cut'?'':`<path class="glint ${kind}" pathLength="100" d="${d}"/>`}`;
 };
 svg.innerHTML=rowButtons.map(r=>line(start,point(r,stacked?'right':'left'),r.classList.contains('out')?'cut':r.classList.contains('chosen')?'selected':'possible')).join('')+
 rowButtons.filter(r=>r.classList.contains('chosen')).map(r=>line(point(r,stacked?'left':'right'),finish,'selected final')).join('');
}
function animateLab(){
 lab.classList.remove('flow');
 routeWires();
 if(!reduced){void lab.offsetWidth;lab.classList.add('flow')}
}
function drawLab(){
 const eligible=accounts.filter(a=>fits(a,level)),best=eligible[0];
 if(!eligible.some(a=>a.id===override))override=null;
 const selected=eligible.find(a=>a.id===override)||best;
 const advice=accounts.find(a=>fits(a,brief));
 const preset=selected?.models[level];
 const changed=level!==brief||selected!==best||!!modelOverride;
 press($$('#tasks button'),brief);press($$('#assessments button'),level);
 $('#brief').innerHTML=briefs[brief][0];$('#why').textContent=briefs[brief][1];
 $('#sized').innerHTML=`${levels[brief]} <i class="strength" aria-hidden="true">${levels.map((_,i)=>`<i class="${i<=brief?'lit':''}"></i>`).join('')}</i>`;
 $('#eligible').textContent=eligible.length+' of '+accounts.length+' eligible';
 $('#reserve').setAttribute('aria-checked',reserve);
 rowButtons.forEach((b,i)=>{
  const a=accounts[i],rank=eligible.indexOf(a)+1,chosen=a===selected;
  const blocked=a.max<level,firstForHarness=eligible.find(x=>x.id===a.id);
  const reason=!capacity(a)&&!blocked?'At reserve':levels[a.max]+' max';
  b.classList.toggle('out',!rank);b.classList.toggle('chosen',chosen);
  b.disabled=!rank||firstForHarness!==a||accepted;
  b.title=!rank?(blocked?'Above the work limit for '+a.name:'No room after reserve'):firstForHarness!==a?firstForHarness.name+' comes first on this harness':chosen?'Selected for this example':'Choose '+a.name;
  b.setAttribute('aria-pressed',chosen);
  b.querySelector('.room').textContent=capacity(a)+'%';
  b.querySelector('.gauge i').style.width=capacity(a)+'%';
  b.querySelector('.cap').textContent=reason;
  b.querySelector('.place').innerHTML=chosen?icon('check',17):rank?'#'+rank:'×';
 });
 $('#proposal').textContent=accepted?'Lead accepted':changed?'Lead’s choice':'routr suggests';
 const picker=$('#modelPick');
 const models=selected?[...new Set([...modelChoices(selected.id),preset])]:[];
 const description=modelOverride?'Lead’s model':preset==='Lead chooses'?'No preset':'Your preset';
 $('#result').innerHTML=selected?`<div>${logo(selected.id,28)} ${selected.name}</div><small>${levels[level]} · ${description}</small>`:'<div>Hold the work</div><small>No eligible accounts</small>';
 picker.hidden=!selected;
 picker.disabled=accepted||models.length<2;
 picker.innerHTML=models.map(model=>`<option>${model}</option>`).join('');
 picker.value=modelOverride||preset||'';
 picker.onchange=()=>{modelOverride=picker.value===preset?null:picker.value;drawLab()};
 $('#outcome').classList.toggle('empty',!selected);
 $('#assess').textContent=level===brief?'Lead’s work level':'Lead’s level · '+levels[brief]+' → '+levels[level];
 $$('#assessments button').forEach(b=>b.disabled=accepted);
 accept.disabled=!selected;
 accept.innerHTML=accepted?'Reconsider':(changed?'Use this route':'Accept suggestion')+' '+icon('arrow',17);
 $('#accountWhy').textContent=!selected?'No account has room at this level. The lead can hold the work or ask you.':
  accepted?`The lead picked ${selected.name} for ${levels[level]} work. This example starts no worker.`:
  modelOverride?`For ${levels[level]} work on ${selected.name}, the lead chose ${modelOverride} for this task. Your saved settings stay the same.`:
  changed?`${advice?'routr suggested '+advice.name+' for '+levels[brief]+' work.':'No account qualified for '+levels[brief]+' work.'} The lead chose ${levels[level]} on ${selected.name}.`:
  best.name==='Codex 2'&&reserve?'Codex 1 reached its reserve. Codex 2 has the most usable room left for '+levels[level]+' work.':
  `${best.name} has the most usable room for ${levels[level]} work. ${accounts[0]!==best?accounts[0].name+' has more room, but its limit is '+levels[accounts[0].max]+'.':'These plans have the same priority.'}`;
 animateLab();
}
function refreshRoute(){modelOverride=null;accepted=false;drawLab()}
function assess(l){level=l;override=null;refreshRoute()}
$$('#tasks button').forEach((b,i)=>b.onclick=()=>{brief=i;assess(i)});
$$('#assessments button').forEach((b,i)=>b.onclick=()=>assess(i));
rowButtons.forEach((b,i)=>b.onclick=()=>{override=accounts[i].id;refreshRoute()});
$('#reserve').onclick=()=>{reserve=!reserve;refreshRoute()};
accept.onclick=()=>{accepted=!accepted;drawLab()};
$('#reroute').hidden=reduced;
$('#reroute').onclick=animateLab;
drawLab();
new ResizeObserver(routeWires).observe($('.journey'));
const enterLab=new IntersectionObserver(([e])=>{if(e.isIntersecting){animateLab();enterLab.disconnect()}},{threshold:.34});
enterLab.observe(lab);
// Keep edits in a draft until applied. The dialog never writes to routr or to disk.
const sample=$('#sample'),selector=$('#settingAccount'),limit=$('#limit');
let draft;
const opts=list=>list.map((name,i)=>`<option value="${i}">${name}</option>`).join('');
selector.innerHTML=opts(accounts.map(a=>a.name));limit.innerHTML=opts(levels);
function editSample(){
 const a=draft[+selector.value],choices=[...modelChoices(a.id),'Lead chooses'];
 limit.value=a.max;
 $('#presets').innerHTML=levels.map(name=>`<label>${name}<select>${opts(choices)}</select></label>`).join('');
 $$('#presets select').forEach((s,i)=>{
  s.disabled=i>a.max;s.value=choices.indexOf(a.models[i]);s.onchange=()=>a.models[i]=choices[+s.value];
 });
}
selector.onchange=editSample;limit.onchange=()=>{draft[+selector.value].max=+limit.value;editSample()};
$('#configure').onclick=()=>{
 draft=structuredClone(accounts);selector.value=Math.max(0,rowButtons.findIndex(r=>r.classList.contains('chosen')));
 editSample();sample.showModal();
};
$('#dismiss').onclick=()=>sample.close();
$('#defaults').onclick=()=>{draft=sampleAccounts();editSample()};
$('#preferences').onsubmit=e=>{e.preventDefault();accounts=draft;sample.close();refreshRoute()};
// Illustrate the same exchanges with different participants. Only registered lead harnesses can occupy a lead slot.
const teams=workers.filter(w=>!w.lead).concat(workers.filter(w=>w.lead)).map((worker,i,list)=>{
 const peer=list[(i+1)%list.length];
 const eligible=leads.filter(l=>l!==worker);
 return {lead:eligible[i%eligible.length]??leads[0],worker,peer};
});
const teamExample=$('#examples');
let channel=0;
// The diagram places people by role. The moving strokes follow the direction of the exchange.
function diagram(i,{worker,peer,lead}){
 const other=leads.find(l=>l!==lead);
 const at=(x,y)=>`style="left:${x}%;top:${y}%"`;
 const node=(h,name,x,y,primary=false)=>`<div class="actor ${primary?'primary':''}" ${at(x,y)}>
 <b>${h?logo(h.id,26):icon('terminal',21)}</b>
 <div><small>${name}</small><strong>${h?.label||'Subagent'}</strong></div></div>`;
 const label=(x,y,caption,words,kind='')=>`<div class="utterance ${kind}" ${at(x,y)}><small>${caption}</small>${words}</div>`;
 const wire=(path,kind='')=>`<path class="wire ${kind}" d="${path}"/>${kind==='link'?'':`<path d="${path}" pathLength="100" class="pulse ${kind}"/>`}`;
 const arrow=(x,y,angle=0,kind='')=>`<path class="tip ${kind}" d="M-6 -6 0 0 -6 6" transform="translate(${x} ${y}) rotate(${angle})"/>`;
 const grid=(wires,body)=>`<div class="network net${i}"><svg aria-hidden="true" viewBox="0 0 600 340" preserveAspectRatio="none" fill="none" stroke-linecap="round" stroke-linejoin="round">${wires}</svg>${body}</div>`;
 const fork='M300 52V90Q300 106 284 106H154Q138 106 138 122V180M300 90Q300 106 316 106H446Q462 106 462 122V180';
 if(i===0)return grid(
  wire('M300 286H174Q150 286 150 262V78Q150 54 174 54H300')+arrow(150,89,-90)+
  wire('M300 54H426Q450 54 450 78V262Q450 286 426 286H300','return')+arrow(450,251,90,'return'),
  node(lead,'Lead',50,16,true)+node(worker,'Fix worker',50,84)+
  label(25,50,'01 &nbsp; ↑ &nbsp; Question','Do retries get another 30 seconds?')+
  label(75,50,'02 &nbsp; ↓ &nbsp; Reply','No. Share one deadline across all attempts.','return'));
 if(i===1)return grid(
  wire(fork,'link')+wire('M138 180H462')+arrow(346,180),
  node(lead,'Lead',50,14,true)+`<div class="permission">${icon('check',14)} Pair allowed</div>`+
  node(worker,'Fix worker',23,53)+node(peer,'Test worker',77,53)+
  `<div class="packet">${icon('message',20)}</div>`+
  label(23,82,'Note sent','The slow fixture triggers the timeout.')+label(77,82,'Note read','I’ll use it for the retry test.','return'));
 if(i===2)return grid(
  wire('M138 119H462')+arrow(328,119)+wire('M462 143H138','return')+arrow(272,143,180,'return'),
  `<div class="territory">${icon('branch',14)} export-fix</div><div class="territory second">${icon('branch',14)} api-cleanup</div>`+
  node(lead,'Lead',23,38,true)+node(other,'Lead',77,38,true)+
  label(23,73,'Question','I’m editing the retry loop. Are you?')+label(77,73,'Reply','Just the caller. The loop is yours.','return'));
 return grid(wire('M300 80V111Q300 127 284 127H162Q146 127 146 143V192')+
  wire('M454 192V143Q454 127 438 127H316Q300 127 300 111V80','return')+arrow(146,149,90)+arrow(454,143,-90,'return'),
  `<div class="territory nest">${icon('terminal',15)} One harness session</div>`+
  node(worker,'Parent worker',50,22,true)+node(null,'Trace',24.3,57)+node(null,'Review',75.7,57)+
  label(25,82,'Task','Find the reset in the retry loop.')+label(75,82,'Finding','Reconnecting resets the timer.','return'));
}
const modes=[
 ['Worker and lead','Ask a question and get a decision.','message','A worker asks with <code>routr ask</code>. The question wakes the lead’s <code>routr wait</code> so the lead can read it and reply.'],
 ['Two workers','Pass a finding directly to a peer.','branch','The lead allows this pair to exchange notes and can inspect the conversation. Decisions still go to the lead.'],
 ['Two leads','Coordinate across worktrees.','message','Leads can coordinate across worktrees in the same local Git project. An idle lead sees a notice at its next prompt.'],
 ['Native subagents','Delegate inside one harness.','terminal','Where supported, the parent can spawn subagents inside its own harness. They share its place on the team. <a href="#docs/agents">Harness support →</a>']
];
$('#channels').innerHTML=modes.map(([name,desc,symbol])=>`<button aria-controls="chat">${icon(symbol,21)}<span><strong>${name}</strong><small>${desc}</small></span>${icon('arrow')}</button>`).join('');
function chat(i){
 channel=i;
 const value=teamExample.value||'0';
 press($$('#channels button'),i);
 $('#chat').innerHTML=diagram(i,teams[+value])+`<div class="explain">${modes[i][3]}</div>`;
 $('.chatselect label').textContent=['Worker harness','Worker pair','Linked worktrees','Parent harness'][i];
 teamExample.hidden=i===2;
 teamExample.innerHTML=teams.map(({worker,peer},j)=>`<option value="${j}">${worker.label}${i===1?' + '+peer.label:''}</option>`).join('');
 teamExample.value=value;
}
$$('#channels button').forEach((b,j)=>b.onclick=()=>chat(j));
teamExample.onchange=()=>chat(channel);chat(0);
new IntersectionObserver(([e])=>$('#chat').classList.toggle('visible',e.intersectionRatio>=.5),{threshold:.5}).observe($('#chat'));
// A local, scripted time line. No shell, accounts or live output are involved.
const panes=[['claude','Claude Code','Lead'],['codex','Codex','Fix'],['grok','Grok Build','Tests']];
$('#panes').innerHTML=panes.map(([id,title,role])=>`<div class="pane"><div class="panehead">${logo(id,18)}${title}<span>${role}</span><small></small></div><div class="screen"></div></div>`).join('');
const chapters=[['Steer',0],['Relay',5100],['Confirm',10300],['Verify',15900]];
const end=22200;
$('#scenes').innerHTML=chapters.map(([name],i)=>`<button><span>0${i+1}</span>${name}</button>`).join('');
const seek=$$('#scenes button');
const change='Make it 20s total, including retries. Tell both workers.';
const steering=[
 // Each frame retains the earlier lines that are still relevant in that pane.
 [0,0,'Working','● Fixing the nightly export with two workers.'],
 [0,1,'Editing','~ export.ts','  const deadline = start + 30_000'],
 [0,2,'Writing','~ export.test.ts','  expect(elapsed).toBe(30_000)'],
 [600,0,'You','❯ '+change],
 [1900,1,'Editing','› Moving the deadline outside the loop…'],
 [2750,2,'Writing','› Simulating a slow first attempt…'],
 [3700,0,'Inspecting','● Bash(git diff -- export.ts)','  ⎿  The patch still allows 30s.'],
 [5350,0,'Sending','● I’ll check that both workers saw the change.'],
 [6700,0,'Sending','› routr · message → fix','  ⎿  Share 20s across retries. Confirm?'],
 [8200,0,'Sending','› routr · message → tests','  ⎿  Cover the 20s boundary. Confirm?'],
 [9200,1,'Reading','› routr mail  ·  read lead request'],
 [9900,2,'Reading','› routr mail  ·  read lead request'],
 [10500,1,'Editing','- const deadline = start + 30_000','+ const deadline = start + 20_000'],
 [11600,1,'Replied','✓ Sent reply  ·  One 20s deadline.'],
 [12300,0,'1 of 2 replies','✓ fix   → One 20s deadline.'],
 [12900,2,'Writing','- expect(elapsed).toBe(30_000)','+ expect(elapsed).toBe(20_000)'],
 [13900,2,'Replied','✓ Sent reply  ·  Testing the 20s cutoff.'],
 [14600,0,'2 of 2 replies','✓ tests → Testing the 20s cutoff.'],
 [16000,0,'Reviewing','● Both confirmed. I’ll check the diff.'],
 [16700,1,'Done','✓ Updated export.ts'],
 [17100,2,'Done','✓ Added the retry regression test.'],
 [17900,0,'Testing','● Bash(bun test export.test.ts)'],
 [18700,0,'Testing','-   Original   FAIL   received 30s'],
 [19800,0,'Verified','+   Patched    PASS   received 20s'],
 [20600,0,'Verified','✓ Verified. Retries share the 20s limit.']
];
const player=$('#review'),run=$('#run'),windows=$$('.pane');
// Show a handoff across the pane divider at each send and reply.
const handoffs=[[6700,1,false],[8200,2,false],[11600,1,true],[13900,2,true]];
const envelope=document.createElement('div');
envelope.innerHTML=icon('message',17);
$('#panes').append(envelope);
const lines=steering.map(([at,id,state,...text])=>{
 const el=document.createElement('div');
 el.className='entry';
 const rows=text.map(t=>{
  const row=document.createElement('div');
  row.className=({'❯':'prompt','~':'file','+':'added','-':'removed','✓':'done','›':'tool',' ':'muted'})[t[0]]||'output';
  row.textContent=t;el.append(row);return row;
 });
 windows[id].querySelector('.screen').append(el);
 return {at,id,state,el,typing:at===600?rows[0]:null};
});
let time=reduced?5000:0,auto=!reduced,inView=false,frame,lastTick,previous=-1,lastChar=-1;
const format=t=>'0:'+String(Math.floor(t/1000)).padStart(2,'0');
function scrub(t){
 time=Math.min(end,t);
 const index=lines.findLastIndex(l=>l.at<=time);
 const typing=time>=600&&time<3700;
 const typed=Math.max(0,Math.min(change.length,Math.floor((time-600)/44)));
 if(index!==previous||typed!==lastChar){
  lastChar=typed;
  const focus=typing?0:lines[index].id;
  for(const l of lines){
   l.el.hidden=l.at>time||(l.at<3000&&((l.id===1&&time>=10500)||(l.id===2&&time>=12900)));
   if(l.typing)l.typing.textContent='❯ '+change.slice(0,typed);
  }
  windows.forEach((w,id)=>{
   const active=lines.findLast(l=>l.id===id&&l.at<=time);
   const status=w.querySelector('small');
   if(status.textContent!==active.state)status.textContent=active.state;
   w.classList.toggle('current',focus===id);
   w.classList.toggle('complete',active.state==='Done'||active.state==='Verified');
   // Let the oldest output scroll away one complete entry at a time.
   const screen=w.querySelector('.screen');
   for(const entry of screen.children){
    if(screen.scrollHeight<=screen.clientHeight)break;
    if(!entry.hidden&&entry!==active.el)entry.hidden=true;
   }
  });
  previous=index;
 }
 const crossing=handoffs.find(([start])=>time>=start&&time<start+700);
 envelope.hidden=!crossing||reduced;
 if(crossing&&!reduced){
  const [start,id,reply]=crossing,progress=(time-start)/700;
  envelope.className='handoff to'+id+(reply?' incoming':'');
  envelope.style.setProperty('--travel',((reply?1:-1)*(1-progress*2)*32)+'px');
  envelope.style.opacity=Math.min(1,Math.sin(progress*Math.PI)*2);
 }
 const scene=chapters.findLastIndex(([,at])=>time>=at);
 seek.forEach((b,i)=>{
  if(b.getAttribute('aria-pressed')!==String(i===scene))b.setAttribute('aria-pressed',i===scene);
  const from=chapters[i][1],to=chapters[i+1]?.[1]??end;
  b.style.setProperty('--progress',Math.min(100,Math.max(0,(time-from)/(to-from)*100))+'%');
 });
 const stamp=format(time)+' / '+format(end);
 if($('#clock').textContent!==stamp)$('#clock').textContent=stamp;
}
function tick(now){
 if(lastTick!==undefined)scrub(time+Math.min(350,now-lastTick));
 lastTick=now;
 if(time>=end){auto=false;syncMovie()}else frame=requestAnimationFrame(tick);
}
function syncMovie(){
 cancelAnimationFrame(frame);lastTick=undefined;
 const running=auto&&inView&&!document.hidden&&!$('dialog[open]');
 player.classList.toggle('playing',running);
 run.innerHTML=time===end?'↺':icon(auto?'pause':'play',17);
 run.setAttribute('aria-label',time===end?'Replay terminal example':auto?'Pause terminal example':'Play terminal example');
 if(running)frame=requestAnimationFrame(tick);
}
run.onclick=()=>{if(time===end)scrub(0);auto=!auto;syncMovie()};
seek.forEach((b,i)=>b.onclick=()=>{auto=false;scrub((chapters[i+1]?.[1]??end+1)-1);syncMovie()});
new ResizeObserver(()=>{previous=-1;scrub(time)}).observe(player);
scrub(time);syncMovie();
new IntersectionObserver(([e])=>{inView=e.isIntersecting&&e.intersectionRatio>=.32;syncMovie()},{threshold:[0,.32]}).observe(player);
document.addEventListener('visibilitychange',syncMovie);
const watchDialogs=new MutationObserver(syncMovie);
$$('dialog').forEach(d=>watchDialogs.observe(d,{attributes:true,attributeFilter:['open']}));
const commands=['curl -fsSL https://raw.githubusercontent.com/sirkirby/routr/main/install.sh | sh','irm https://raw.githubusercontent.com/sirkirby/routr/main/install.ps1 | iex','routr update'];
function install(i){
 press($$('.installtabs button'),i);
 const intro=i===2?'Update the binary and skills. Your settings carry over. The updater leaves team registration to you.':'Start with one supported coding CLI installed and signed in. The installer adds the binary and skills, then opens guided setup in an interactive terminal.';
 $('#installinfo').innerHTML=`<p>${intro}</p><div class="codebox"><code>${commands[i]}</code><button aria-label="Copy command" class="copy">${icon('copy')}</button></div>
 <p>${i===2?'Run <code>routr setup</code>, choose <b>Local teams</b>, review and save.':'First and full setup can add hooks and a user MCP server to enabled, signed-in default Claude Code and Codex accounts. Choose <b>Skip teams this time</b> to defer. Keys are saved when entered.'} In Codex, review <code>/hooks</code> and decide whether to trust the commands. Start fresh sessions.</p>
 <a class="more" href="#docs/${i===2?'releases':'install'}">${i===2?'Read upgrade notes':'Full installation guide'} ${icon('arrow')}</a>`;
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
const historyPage=pages.find(p=>p.id==='releases');
const latestTag=notes.find(p=>!p.preview);
function releaseList(article){
 article.insertAdjacentHTML('beforeend',`<div class="filter">${icon('search')}<input type="search" aria-label="Filter releases" placeholder="Filter by version or title"><small role="status"></small></div><div id="versions"></div>`);
 const field=$('.filter input');
 function filter(){
  const q=field.value.toLowerCase().trim();
  const matches=notes.filter(n=>(n.id+' '+n.title).toLowerCase().includes(q));
  $('.filter small').textContent=matches.length+' of '+notes.length;
  $('#versions').innerHTML=matches.map(n=>`<a href="${link(n)}"><div><strong>${n.id}</strong>${n.preview?'<span>Preview</span>':n===latestTag?'<span>Latest tagged</span>':''}<small>${n.preview?'Awaiting tag':n.date}</small></div><div>${escape(n.title)}${icon('arrow',17)}</div></a>`).join('')||'<p>No versions match. Try a shorter version number.</p>';
 }
 field.oninput=filter;filter();
}
const source=$('#markdown');
function openSource(page){
 $('#markdown strong').textContent=page.file;
 $('#markdown pre').textContent=page.md+(page.extra?'\n\n── site/prototype/guides/help.md ──\n\n'+page.extra:'');
 source.showModal();$('#markdown pre').scrollTop=0;
}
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
 for(const n of notes)searchIndex.push({title:n.id+' · '+n.title,page:'Releases',url:link(n),text:n.preview?'Preview · Awaiting tag':n.date});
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
function search(){sample.close();drawer.close();source.close();input.value='';results();finder.showModal();input.focus()}
input.oninput=results;
for(const d of [finder,drawer,source])d.onclick=e=>{if(e.target===d||e.target.closest('[data-close],a'))d.close()};
document.addEventListener('keydown',e=>{
 if(e.key==='Escape') toggleNav(false);
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search();return}
 if(!finder.open)return;
 const list=[input,...$$('#hits a')],i=list.indexOf(document.activeElement);
 // Closing the dialog restores focus to the opener. Consume Enter before it can reopen search.
 if(e.key==='Enter'&&i===0&&list[1]){e.preventDefault();list[1].click()}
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
 const note=notes.find(n=>n.id===id);
 const tab=note||id==='release'||id==='releases'?'releases':id==='teams'?'teams':'start';
 $$('#nav a').forEach(a=>a.classList.toggle('here',a.hash===(docs?'#docs/'+tab:'#'+part)));
 if(!docs){
 document.title='routr · One lead agent. Every subscription.';const target=part&&document.getElementById(part);
 if(target)target.scrollIntoView();else window.scrollTo(0,0);return
 }
 const page=note||pages.find(p=>p.id===id)||(id==='release'?historyPage:pages[0]),index=pages.indexOf(page);
 document.title=page.label+' · routr docs';
 if(rendered!==page.id){
 rendered=page.id;
 const group=note?.group||pages.slice(0,index+1).reverse().find(p=>p.group).group;
 const trail=note?`<a class="back" href="${link(historyPage)}">Releases</a>`:group;
 $('.crumb').innerHTML=`<button class="drawerbtn">${icon('menu')} Docs</button><a class="root" href="#docs/start">Docs</a> <span>/</span> ${trail} <span>/</span> ${page.label}<button class="source">${icon('book',15)} View Markdown</button>`;
 $('.source').onclick=()=>openSource(page);
 const article=$('.prose');article.innerHTML=page.html;
 if(page===historyPage)releaseList(article);
 if(page.id==='teams')article.querySelector('p').insertAdjacentHTML('afterend','<a class="more" href="#teams">Try the team examples '+icon('arrow')+'</a>');
 $('#contents').hidden=page===historyPage;
 article.querySelectorAll('pre').forEach(p=>p.insertAdjacentHTML('beforeend',`<button class="copy" aria-label="Copy code">${icon('copy')}</button>`));
 headings=$$('.prose h2,.prose h3').filter(h=>h.id);
 $('#contents').innerHTML='<strong>On this page</strong>'+headings.map(h=>`<a class="${h.tagName}" href="${link(page)}/${h.id}">${escape(h.textContent)}</a>`).join('')+`<a class="up" href="${link(page)}">Back to top ↑</a>`;
 const related=(p,prev)=>p?`<a href="${link(p)}"><small>${prev?'← Previous':'Next →'}</small>${p.label}</a>`:'<span></span>';
 $('.prevnext').innerHTML=note?related(historyPage,true)+related(notes[notes.indexOf(note)+1],false):related(pages[index-1],true)+related(pages[index+1],false);
 $$('#sidebar a,#drawer a').forEach(a=>a.classList.toggle('here',a.hash===link(note?historyPage:page)));
 const active=$('#sidebar .here');if(active)$('#sidebar').scrollTop=Math.max(0,active.offsetTop-350);
 }
 const dest=anchor&&$('.prose').querySelector('#'+CSS.escape(decodeURIComponent(anchor)));if(dest){const parent=dest.closest('details');if(parent)parent.open=true;dest.scrollIntoView();}else window.scrollTo(0,0);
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
