import {validateCards} from './cards-model.js';

async function start(){
  const root=document.querySelector('#home-cards');
  const response=await fetch(new URL('cards.json',import.meta.url),{cache:'no-cache'});
  const {cards,fallback}=validateCards(await response.json());
  const cover=root.querySelector('.header-cover');
  if(!cards.length && !fallback.blurb && fallback.photo.endsWith('/480b4d75372f0c3ee2ea.jpeg')){
    cover.querySelector('h1').textContent=fallback.title;
    return;
  }
  if(!cards.length)cards.push(fallback);
  const track=document.createElement('div');
  track.className='card-track';
  const controls=document.createElement('div');
  controls.className='card-controls';
  let current=0, timer, paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function show(index){
    current=index%cards.length;
    [...track.querySelectorAll('.header-cover')].forEach((slide,i)=>{
      slide.style.transform='translateX('+((i-current)*100)+'%)';
      slide.inert=i!==current;
      controls.children[i].setAttribute('aria-current',String(i===current));
    });
    clearTimeout(timer);
    if(!paused&&cards.length>1&&!document.hidden)timer=setTimeout(()=>show(current+1),5000);
  }
  cards.forEach(({title,blurb,photo},i)=>{
    const slide=cover.cloneNode(true);
    const image=slide.querySelector('img');
    image.src=new URL(photo.slice(1),import.meta.url);
    if(photo.startsWith('/uploads/'))image.style.objectPosition='center';
    const heading=slide.querySelector('h1');
    heading.textContent=title;
    heading.removeAttribute('style');
    if(blurb){
      const description=document.createElement('p');
      description.textContent=blurb;
      heading.after(description);
    }
    track.append(slide);
    const dot=document.createElement('button');
    dot.type='button';
    dot.setAttribute('aria-label', 'Show card '+(i+1)+' of '+cards.length+' — '+title);
    dot.onclick=()=>show(i);
    controls.append(dot);
  });
  if(cards.length>1){
    const toggle=document.createElement('button');
    function label(){
      toggle.textContent=paused?'▶':'Ⅱ';
      toggle.setAttribute('aria-label',paused?'Play slideshow':'Pause slideshow');
    }
    toggle.onclick=()=>{paused=!paused;label();show(current);};
    label();
    controls.append(toggle);
    track.append(controls);
    document.addEventListener('visibilitychange',()=>show(current));
  }
  show(0);
  root.replaceChildren(track);
}
start().catch(error=>console.warn('Showing the original Welcome section.',error));
