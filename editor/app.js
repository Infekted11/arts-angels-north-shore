import DOMPurify from 'dompurify';
import {GitHubPosts} from './github.js';
import {toBase64} from '../public/editor-crypto.js';
export async function startEditor({key,base}){
const clean=body=>{
  const value=DOMPurify.sanitize(body,{ALLOWED_TAGS:['p','div','br','b','strong','i','em','u','h2','h3','h4','ul','ol','li','blockquote','a','img','hr','pre','code','table','thead','tbody','tr','th','td','iframe'],ALLOWED_ATTR:['href','src','alt','title','loading','class'],ALLOW_DATA_ATTR:false,ADD_DATA_URI_TAGS:['a'],ALLOWED_URI_REGEXP:/^(?:(?:https?|mailto):|\/(?!\/)|#|data:(?:image\/(?:png|jpeg|gif|webp)|application\/pdf|text\/plain|application\/vnd.openxmlformats-officedocument.wordprocessingml.document);base64,)/i});
  const doc=new DOMParser().parseFromString(value,'text/html');
  for(const frame of doc.querySelectorAll('iframe'))if(!/^\/(?:assets|uploads)\/[^?#]+\.pdf$/i.test(frame.getAttribute('src')||''))frame.remove();
  for(const element of doc.querySelectorAll('[src],[href]'))for(const attr of ['src','href']){
    let url=element.getAttribute(attr);if(url?.startsWith(base.href)){url='/'+url.slice(base.href.length);element.setAttribute(attr,url);}if(url&&base.pathname!=='/'&&url.startsWith(base.pathname))element.setAttribute(attr,'/'+url.slice(base.pathname.length));
  }
  return doc.body.innerHTML;
};
const displayBody=body=>{
  const doc=new DOMParser().parseFromString(clean(body),'text/html');
  for(const element of doc.querySelectorAll('[src],[href]'))for(const attr of ['src','href']){
    const url=element.getAttribute(attr);if(url?.startsWith('/')&&!url.startsWith('//'))element.setAttribute(attr,new URL(url.slice(1),base).href);
  }
  return doc.body.innerHTML;
};
const response=await fetch(new URL('editor/posts.json',base),{cache:'no-store'});
if(!response.ok)throw new Error('Unable to load posts.');
const backend=new GitHubPosts({key,seed:await response.json(),clean});
const $=selector=>document.querySelector(selector);
let current=null,revision=null,published=false,dirty=false,busy=false,savedRange=null;
const message=text=>{$('#message').textContent=text;};
async function api(path,body){
  if(path==='posts')return {posts:backend.list()};
  if(path.startsWith('post/')){const data=backend.open(path.slice(5));return {...data,post:{...data.post,body:displayBody(data.post.body)}};}
  if(path==='save')return backend.save({...body,body:clean(body.body)});
  if(['publish','unpublish','delete'].includes(path))return backend.mutate(path,body.id,body.revision);
  if(path==='upload'){
    const file=body.get('file');
    const types=['image/png','image/jpeg','image/gif','image/webp','application/pdf','text/plain','application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if(!file||!types.includes(file.type)||file.size>3*1024*1024)throw new Error('Choose an image, PDF, text or Word file under 3 MB.');
    return {url:`data:${file.type};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`,name:file.name,type:file.type};
  }
  throw new Error('Unknown editor action.');
}
function edited(){dirty=true;$('#post-state').textContent='Unsaved changes';}
function setBusy(value){busy=value;document.querySelectorAll('#post-form button,#back,#logout').forEach(b=>b.disabled=value);$('#unpublish').hidden=!published;$('#delete').hidden=!current;}
async function task(callback){if(busy)return;setBusy(true);message('');try{await callback();}catch(error){message(error.message);}finally{setBusy(false);}}
async function library(){
  const {posts}=await api('posts');
  $('#grid').replaceChildren();
  const add=document.createElement('button');add.className='post-card new-post';add.innerHTML='<span class="plus" aria-hidden="true">+</span><span>New post</span>';add.addEventListener('click',()=>task(()=>openPost()));$('#grid').append(add);
  for(const post of posts){
    const card=document.createElement('button');card.className='post-card';
    const badge=document.createElement('span');badge.className=`badge${post.hasDraft?' draft':''}`;badge.textContent=post.published?(post.hasDraft?'Published · Draft changes':'Published'):'Draft';
    const title=document.createElement('h2');title.textContent=post.title;
    const date=document.createElement('p');date.textContent=new Date(post.updatedAt).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
    card.append(badge,title,date);card.addEventListener('click',()=>task(()=>openPost(post.id)));$('#grid').append(card);
  }
  $('#count').textContent=`${posts.length} post${posts.length===1?'':'s'}`;
  $('#library').hidden=false;$('#workspace').hidden=true;
}
async function openPost(id){
  let post={title:'',body:''};
  current=null;revision=null;published=false;
  if(id){const data=await api(`post/${id}`);post=data.post;revision=data.revision;published=data.published;current=post.id;}
  $('#title').value=post.title;$('#contents').innerHTML=displayBody(post.body);dirty=false;savedRange=null;
  $('#post-state').textContent=published?'Published version stays live':'Unpublished draft';
  $('#library').hidden=true;$('#workspace').hidden=false;setBusy(busy);message('');$('#title').focus();
}
async function save(){
  if(!$('#title').reportValidity())throw new Error('Enter a post title.');
  const data=await api('save',{id:current,revision,title:$('#title').value,body:$('#contents').innerHTML});
  current=data.draft.id;revision=data.revision;dirty=false;
  $('#post-state').textContent='Saved in drafts';message('Draft saved.');
}
$('#post-form').addEventListener('submit',event=>{event.preventDefault();task(save);});
$('#title').addEventListener('input',edited);$('#contents').addEventListener('input',edited);
$('#back').addEventListener('click',()=>task(async()=>{if(dirty){await save();}await library();$('#grid button').focus();}));
$('#publish').addEventListener('click',()=>task(async()=>{
  if(!confirm(published?'Publish these changes to the live post?':'Publish this post?'))return;
  if(dirty||!revision)await save();
  const result=await api('publish',{id:current,revision});revision=result.revision;published=true;$('#contents').innerHTML=displayBody(backend.open(current).post.body);$('#post-state').textContent='Publication queued';message('Published to GitHub. The live site will update when deployment finishes.');
}));
$('#unpublish').addEventListener('click',()=>task(async()=>{
  if(!confirm('Unpublish this post? A private draft will remain.'))return;
  if(dirty)await save();
  await api('unpublish',{id:current});published=false;
  const data=await api(`post/${current}`);revision=data.revision;
  $('#post-state').textContent='Unpublished draft';message('Unpublished in GitHub. The live site will update when deployment finishes.');
}));
$('#delete').addEventListener('click',()=>task(async()=>{
  if(!confirm('Delete this post and its draft permanently?'))return;
  await api('delete',{id:current});dirty=false;current=null;await library();message('Post deleted.');
}));
$('#logout').addEventListener('click',()=>task(async()=>{if(dirty)await save();location.reload();}));
window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
document.addEventListener('selectionchange',()=>{
  const selection=getSelection();if(selection.rangeCount&&$('#contents').contains(selection.anchorNode))savedRange=selection.getRangeAt(0).cloneRange();
  if(document.activeElement===$('#contents')) for(const cmd of ['bold','italic','underline'])document.querySelector(`[data-command="${cmd}"]`).setAttribute('aria-pressed',String(document.queryCommandState(cmd)));
});
function restoreSelection(){
  $('#contents').focus();const selection=getSelection();selection.removeAllRanges();
  if(savedRange&&$('#contents').contains(savedRange.commonAncestorContainer))selection.addRange(savedRange);
  else{const range=document.createRange();range.selectNodeContents($('#contents'));range.collapse(false);selection.addRange(range);}
}
for(const button of document.querySelectorAll('[data-command]')){
  button.addEventListener('mousedown',event=>event.preventDefault());
  button.addEventListener('click',()=>{restoreSelection();document.execCommand(button.dataset.command,false,button.dataset.value||null);edited();});
}
$('#contents').addEventListener('keydown',event=>{
  if((event.metaKey||event.ctrlKey)&&['b','i','u'].includes(event.key.toLowerCase())){
    event.preventDefault();document.execCommand({b:'bold',i:'italic',u:'underline'}[event.key.toLowerCase()]);edited();
  }
});
$('#contents').addEventListener('paste',event=>{
  event.preventDefault();document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));edited();
});
$('#insert-file').addEventListener('mousedown',event=>event.preventDefault());
$('#insert-file').addEventListener('click',()=>$('#file').click());
$('#file').addEventListener('change',()=>task(async()=>{
  const file=$('#file').files[0];if(!file)return;
  const form=new FormData();form.append('file',file);
  const attachment=await api('upload',form);restoreSelection();
  const element=document.createElement(attachment.type.startsWith('image/')?'img':'a');
  if(element.tagName==='IMG'){element.src=attachment.url;element.alt=attachment.name;}
  else{element.href=attachment.url;element.textContent=attachment.name;}
  document.execCommand('insertHTML',false,element.outerHTML);edited();$('#file').value='';
}));
$('#connect-form').addEventListener('submit',event=>{
  event.preventDefault();task(async()=>{
    const input=$('#github-token'),token=input.value;input.value='';
    await backend.connect(token);
    $('#connection-state').textContent='Connected';$('#github-settings').open=false;
    if(!dirty)await library();message('Connected to GitHub. Drafts are encrypted before saving.');
  });
});
await library();

}
