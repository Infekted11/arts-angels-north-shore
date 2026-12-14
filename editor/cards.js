import {encrypt,decrypt,toBase64} from '../public/editor-crypto.js';
import {validateCards} from '../public/cards-model.js';
import defaults from './original-welcome.json';
import {prepareGalleryImage,GALLERY_ACCEPT} from './gallery-image.js';

const live='public/cards.json', draft='cards/draft.json', context='aans:cards:v1';
async function resize(file){
  const bitmap=await createImageBitmap(await prepareGalleryImage(file));
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));
  canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg',.86);
}

export function mountCardsEditor({backend,base,task,message}){
  const section=document.createElement('section');
  section.id='cards-workspace';
  section.hidden=true;
  document.querySelector('main').append(section);
  let value,expected,dirty=false;
  const previews=new Map();
  async function save(publish=false){
    const next=structuredClone(validateCards(value,true));
    const changes=[];
    if(publish){
      for(const card of [...next.cards,next.fallback]){
        if(!card.photo.startsWith('data:'))continue;
        const path='public/uploads/cards/'+crypto.randomUUID()+'.jpg';
        changes.push(await backend.stagePostBlob(path,card.photo.split(',')[1]));
        previews.set('/'+path.slice(7),card.photo);
        card.photo='/'+path.slice(7);
      }
      changes.push({path:live,content:toBase64(new TextEncoder().encode(JSON.stringify(validateCards(next))))});
    }
    changes.push(await backend.stagePostBlob(draft,JSON.stringify(await encrypt(next,backend.key,context))));
    const result=await backend.commit(publish?'Publish cards':'Save encrypted cards draft',changes,{...expected});
    for(const [path,sha] of result.files)if(path in expected)expected[path]=sha;
    value.cards.forEach((card,i)=>card.photo=next.cards[i].photo);
    value.fallback.photo=next.fallback.photo;
    dirty=false;
    message(publish?'Cards published.':'Cards draft saved.');
  }
  function render(){
    section.innerHTML=`<div class="library-heading"><h1>Cards</h1><span>${value.cards.length} of 5</span></div>
      <p>Cards appear in this order and rotate every five seconds. Publish to update the homepage.</p>
      <div class="card-fields"></div>
      <button type="button" id="add-card">+ New card</button>
      <details><summary>Default card</summary><p>Shown only when there are no cards. The photo fills the banner behind the title and blurb.</p></details>
      <div class="cards-actions"><button id="save-cards">Save draft</button><button id="publish-cards">Publish cards</button></div>`;
    const add=section.querySelector('#add-card');
    add.hidden=value.cards.length>=5;
    add.onclick=()=>{
      value.cards.push({title:'',blurb:'',photo:''});
      dirty=true;render();
      section.querySelector('.card-fields fieldset:last-child input').focus();
    };
    section.querySelector('#save-cards').onclick=()=>task(()=>save());
    section.querySelector('#publish-cards').onclick=()=>task(()=>save(true));
    function fields(card,index){
      const fallback=index===undefined;
      const box=document.createElement('fieldset');
      box.innerHTML=`<legend>${fallback?'Default':'Card '+(index+1)}</legend>
        <label>Title<input maxlength="120"></label>
        <label>Blurb${fallback?" (optional)":""}<textarea maxlength="800" rows="4"></textarea></label>
        <img alt="Photo preview"><label>Photo<input type="file" accept="${GALLERY_ACCEPT}"></label>
        <button type="button">${fallback?'Restore Welcome':'Delete card'}</button>`;
      for(const [key,input] of [['title',box.querySelector('input')],['blurb',box.querySelector('textarea')]]){
        input.value=card[key];
        input.oninput=()=>{card[key]=input.value;dirty=true;};
      }
      const img=box.querySelector('img');
      img.hidden=!card.photo;
      if(card.photo)img.src=previews.get(card.photo) || (card.photo.startsWith('/')?new URL(card.photo.slice(1),base):card.photo);
      const picker=box.querySelector('[type=file]');
      picker.onchange=()=>task(async()=>{
        if(!picker.files.length)return;
        const file=picker.files[0];
        picker.value='';
        card.photo=await resize(file);
        dirty=true;img.src=card.photo;img.hidden=false;
      });
      box.querySelector('button').onclick=()=>{
        if(!confirm(fallback?'Restore the original Welcome card?':'Delete this card from the draft?'))return;
        if(fallback)value.fallback=structuredClone(defaults.fallback);
        else value.cards.splice(index,1);
        dirty=true;render();
      };
      section.querySelector(fallback?'details':'.card-fields').append(box);
    }
    value.cards.forEach(fields);
    fields(value.fallback);
    section.querySelector('details').open=!value.cards.length;
  }
  return {
    async show(){
      if(!value){
        const {files}=await backend.snapshot();
        expected={[live]:files.get(live)||null,[draft]:files.get(draft)||null};
        value=expected[draft]?validateCards(await decrypt(await backend.readBlob(expected[draft]),backend.key,context),true):
          expected[live]?validateCards(await backend.readBlob(expected[live])):structuredClone(defaults);
        render();
      }
      section.hidden=false;
    },
    hide(){section.hidden=true;},
    async saveIfDirty(){if(dirty)await save();}
  };
}
