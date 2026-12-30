const variants={A:'Circuit',B:'Walkthrough',C:'Terminal'};
document.body.insertAdjacentHTML('beforeend',`<div id="study"><button aria-label="Previous design">${icon('left',16)}</button><span aria-live="polite"></span><button aria-label="Next design">${icon('arrow',16)}</button><button title="Hide prototype controls" aria-label="Hide prototype controls">${icon('close',15)}</button></div><button aria-label="Show prototype controls" id="restore" hidden>${icon('sliders',16)}</button>`);
function label(){const v=currentVariant();$('#study span').innerHTML='<small>Prototype</small> '+v+' · '+variants[v]}
function cycle(by){
 const url=new URL(location.href);
 url.hash='';
 url.searchParams.set('variant','ABC'[('ABC'.indexOf(currentVariant())+by+3)%3]);
 try{history.replaceState(null,'',url)}catch{location.href=url;return}
 renderHero();label();route();
}
label();
// Only the hero varies. Leave the shared examples clear of floating controls.
new IntersectionObserver(([entry])=>document.body.classList.toggle('past-hero',!entry.isIntersecting)).observe($('#hero'));
const controls=$$('#study button');
controls[0].onclick=()=>cycle(-1);controls[1].onclick=()=>cycle(1);
controls[2].onclick=()=>{$('#study').hidden=true;$('#restore').hidden=false};
$('#restore').onclick=()=>{$('#study').hidden=false;$('#restore').hidden=true};
addEventListener('keydown',e=>{
 if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.target.closest('input,textarea,select,[contenteditable],dialog')||!['ArrowLeft','ArrowRight'].includes(e.key)||document.body.classList.contains('past-hero')||$('#study').hidden||$('#landing').hidden||$('dialog[open]'))return;
 cycle(e.key==='ArrowLeft'?-1:1)
});
