import {deriveKey,decrypt} from './editor-crypto.js';
const base=new URL('./',import.meta.url);
document.querySelector('#login').addEventListener('submit',async event=>{
  event.preventDefault();const button=event.target.querySelector('button'),input=document.querySelector('#password');
  button.disabled=true;document.querySelector('#message').textContent='Unlocking…';
  let key,workspace;
  try{
    const response=await fetch(new URL('editor/locked.json',base),{cache:'no-store'});
    if(!response.ok)throw new Error('Unavailable');
    const envelope=await response.json();
    key=await deriveKey(input.value,envelope.kdf);input.value='';
    workspace=await decrypt(envelope,key,'aans:editor:v1');
  }catch{
    input.value='';button.disabled=false;document.querySelector('#message').textContent='Incorrect password or the editor could not be loaded.';input.focus();return;
  }
  const page=new DOMParser().parseFromString(workspace,'text/html');
  for(const anchor of page.querySelectorAll('a[href="/"]'))anchor.href=base.href;
  document.body.replaceChildren(...page.body.childNodes);
  document.title='Blog editor — Arts Angels';
  try{const {startEditor}=await import('./editor-app.js');await startEditor({key,base});}
  catch{document.querySelector('#message').textContent='Unable to load the editor. Reload this page and try again.';}
});
