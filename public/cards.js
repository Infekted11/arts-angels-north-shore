import {validateCards} from './cards-model.js';

async function start(){
  const root=document.querySelector('#home-cards');
  const response=await fetch(new URL('cards.json',import.meta.url),{cache:'no-cache'});
  const {cards,fallback}=validateCards(await response.json());
  if(!cards.length){
    root.querySelector('h1').textContent=fallback.title;
    root.querySelector('p').textContent=fallback.blurb;
    const photo=root.querySelector('figure img');
    photo.src=new URL(fallback.photo.slice(1),import.meta.url);
    return;
  }
  const track=document.createElement('div');
  track.className='card-track';
  const controls=document.createElement('div');
  controls.className='card-controls';
  let current=0, timer, paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function show(index){
    current=index%cards.length;
    [...track.children].forEach((slide,i)=>{
      slide.style.transform='translateX('+((i-current)*100)+'%)';
      slide.inert=i!==current;
      controls.children[i].setAttribute('aria-current',String(i===current));
    });
    clearTimeout(timer);
    if(!paused&&cards.length>1&&!document.hidden)timer=setTimeout(()=>show(current+1),5000);
  }
  cards.forEach(({title,blurb,photo},i)=>{
    const slide=document.createElement('article');
    slide.innerHTML='<img alt=""><div><h1></h1><p></p></div>';
    slide.querySelector('img').src=new URL(photo.slice(1),import.meta.url);
    slide.querySelector('h1').textContent=title;
    slide.querySelector('p').textContent=blurb;
    track.append(slide);
    const dot=document.createElement('button');
    dot.type='button';
    dot.setAttribute('aria-label', 'Show card '+(i+1)+' of '+cards.length+' — '+title);
    dot.onclick=()=>show(i);
    controls.append(dot);
  });
  const footer=document.createElement('div');
  footer.className='card-footer';
  footer.append(root.querySelector('.arrow-link'));
  if(cards.length>1){
    const toggle=document.createElement('button');
    function label(){
      toggle.textContent=paused?'▶':'Ⅱ';
      toggle.setAttribute('aria-label',paused?'Play slideshow':'Pause slideshow');
    }
    toggle.onclick=()=>{paused=!paused;label();show(current);};
    label();
    controls.append(toggle);
    footer.append(controls);
    document.addEventListener('visibilitychange',()=>show(current));
  }
  show(0);
  root.replaceChildren(track,footer);
}
start().catch(error=>console.warn('Showing the original Welcome section.',error));
