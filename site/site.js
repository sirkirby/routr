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
document.addEventListener('click',async e=>{
 const b=e.target.closest('.copy');if(!b)return;
 const code=b.parentElement.querySelector('code');
 try{await navigator.clipboard.writeText(code.textContent.trim());b.innerHTML=icon('check');b.title='Copied'}catch{window.getSelection().selectAllChildren(code);b.textContent='Selected'}
 setTimeout(()=>{b.innerHTML=icon('copy');b.title='Copy'},1600)
});
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const finder=$('#finder'), drawer=$('#drawer'), input=$('#finder input');
let searchIndex;
function results(){
 if(!searchIndex)return;
 const q=input.value.toLowerCase().trim(), words=q.split(/\s+/);
 const matches=!q?['start','teams','agents','help','commands'].map(k=>searchIndex.find(m=>m.url==='/docs/'+k+'/')):searchIndex.map(m=>{
 const title=m.title.toLowerCase(),body=m.text.toLowerCase(),terms=title+' '+body;
 if(!words.every(w=>terms.includes(w)))return null;
 return {...m,score:(title.includes(q)?60:0)+(body.includes(q)?12:0)+words.filter(w=>title.includes(w)).length*5};
 }).filter(Boolean).sort((a,b)=>b.score-a.score).slice(0,24);
 $('#hits').innerHTML='<small>'+(q?'Search results':'Start here')+'</small>'+matches.map(m=>{
 const t=m.text.trim().replace(/\s+/g,' '),i=t.toLowerCase().indexOf(q), j=Math.max(0,i-35);
 return `<a href="${escape(m.url)}"><strong>${escape(m.title)}</strong> ${m.page===m.title?'':'<small>'+escape(m.page)+'</small>'}<span>${j?'…':''}${escape(t.slice(j,j+118))}${t.length>j+118?'…':''}</span></a>`;
 }).join('')+(matches.length?'':'<p>No matching sections. Try “agent coordination” or “reserve”.</p>');
 $('#hits').scrollTop=0;
}
const source=$('#markdown');
async function search(){
 $('#sample')?.close();drawer.close();source.close();input.value='';finder.showModal();input.focus();
 if(!searchIndex){
  $('#hits').textContent='Loading documentation…';
  try{
   const response=await fetch('/search.json');
   if(!response.ok)throw Error();
   searchIndex=await response.json();
  }catch{
   $('#hits').innerHTML='<a href="/docs/start/">Search is unavailable. Browse documentation →</a>';return
  }
 }
 results();
}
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
});
function highlightSection(){
 const section=['#teams','#verify','#how'].includes(location.hash);
 $('#nav a').classList.toggle('here',section&&location.pathname==='/');
}
window.addEventListener('hashchange',highlightSection);
highlightSection();
if($('#docs')){
 const active=$('#sidebar .here');
 if(active)$('#sidebar').scrollTop=Math.max(0,active.offsetTop-350);
 $('.source').onclick=()=>{source.showModal();$('#markdown pre').scrollTop=0};
 $$('.prose pre').forEach(p=>p.insertAdjacentHTML('beforeend','<button class="copy" aria-label="Copy code">'+icon('copy')+'</button>'));
 const headings=$$('.prose h2[id],.prose h3[id]');
 const nav=$$('#contents a');
 function updateContents(){
  const i=headings.findLastIndex(h=>h.getBoundingClientRect().top<=125);
  if(nav[i]?.classList.contains('current'))return;
  nav.forEach((a,j)=>a.classList.toggle('current',j===i));
  if(nav[i])$('#contents').scrollTop=Math.max(0,nav[i].offsetTop-260);
 }
 addEventListener('scroll',updateContents,{passive:true});
 updateContents();
}
const field=$('.filter input');
if(field){
 const versions=$$('#versions a');
 function filter(){
  const q=field.value.toLowerCase().trim();
  for(const row of versions)row.hidden=!row.textContent.toLowerCase().includes(q);
  const n=versions.filter(row=>!row.hidden).length;
  $('.filter small').textContent=n+' of '+versions.length;
  $('#no-results').hidden=n>0;
 }
 field.oninput=filter;filter();
}
