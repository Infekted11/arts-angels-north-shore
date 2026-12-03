import {deriveKey,decrypt,passwordProof} from './editor-crypto.js';
import {EDITOR_API,EDITOR_PUBLIC_KEY} from './editor-api.js';
const base=new URL('./',import.meta.url);
document.querySelector('#login').addEventListener('submit',async event=>{
  event.preventDefault();const button=event.target.querySelector('button'),input=document.querySelector('#password');
  button.disabled=true;document.querySelector('#message').textContent='Unlocking…';
  let key,workspace,session;
  try{
    const response=await fetch(new URL('editor/locked.json',base),{cache:'no-store'});
    if(!response.ok)throw new Error('Unavailable');
    const envelope=await response.json();
    const password=input.value;input.value='';
    key=await deriveKey(password,envelope.kdf);
    workspace=await decrypt(envelope,key,'aans:editor:v1');
    const proof=await passwordProof(password,envelope.kdf);
    const login=await fetch(`${EDITOR_API}/login`,{method:'POST',headers:{'Content-Type':'application/json',apikey:EDITOR_PUBLIC_KEY,Authorization:`Bearer ${EDITOR_PUBLIC_KEY}`},body:JSON.stringify({proof})});
    const result=await login.json();
    if(!login.ok)throw new Error(result.error||'Publishing service is unavailable.');
    session=result.session;
  }catch(error){
    input.value='';button.disabled=false;document.querySelector('#message').textContent=error.name==='OperationError'?'Incorrect password.':error.message==='Failed to fetch'?'Unable to reach the publishing service. Please try again.':error.message||'Unable to sign in.';input.focus();return;
  }
  const page=new DOMParser().parseFromString(workspace,'text/html');
  for(const anchor of page.querySelectorAll('a[href="/"]'))anchor.href=base.href;
  document.body.replaceChildren(...page.body.childNodes);
  document.title='Blog editor — Arts Angels';
  try{const {startEditor}=await import('./editor-app.js');await startEditor({key,base,session});}
  catch(error){document.querySelector('#message').textContent=error.message||'Unable to load the editor. Reload this page and try again.';}
});
