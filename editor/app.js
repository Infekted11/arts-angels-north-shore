import {mountCardsEditor} from './cards.js';
import DOMPurify from 'dompurify';
import {GitHubPosts} from './github.js';
import {mountGalleryEditor} from './gallery.js';
import {mountMeetingsEditor} from './meetings.js';
import {toBase64} from '../public/editor-crypto.js';
import {attachmentType,attachmentLink,hydrateAttachments,serializeAttachments,normalizeLinkURL} from './content.js';
export async function startEditor({key,base,session}){
const clean=body=>{
  const source=new DOMParser().parseFromString(body,'text/html');
  serializeAttachments(source.body);
  const value=DOMPurify.sanitize(source.body.innerHTML,{ALLOWED_TAGS:['p','div','br','b','strong','i','em','u','h2','h3','h4','ul','ol','li','blockquote','a','img','hr','pre','code','table','thead','tbody','tr','th','td','iframe'],ALLOWED_ATTR:['href','src','alt','title','loading','class'],ALLOW_DATA_ATTR:false,ADD_DATA_URI_TAGS:['a'],ALLOWED_URI_REGEXP:/^(?:(?:https?|mailto|tel):|\/(?!\/)|#|data:(?:image\/(?:png|jpeg|gif|webp)|application\/pdf|text\/plain|application\/vnd.openxmlformats-officedocument.wordprocessingml.document);base64,)/i});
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
await backend.connect(session);
const $=selector=>document.querySelector(selector);
const fileStatus=document.createElement('p');fileStatus.id='file-status';fileStatus.setAttribute('role','status');fileStatus.hidden=true;$('#attachments').before(fileStatus);
$('#file').accept+=' ,.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.docx';
const showFileStatus=text=>{fileStatus.textContent=text;fileStatus.hidden=!text;};
let current=null,revision=null,published=false,dirty=false,busy=false,savedRange=null;
let gallery=null,meetings=null,cards=null;
let activeTab='news';
function selectEditorTab(name){activeTab=name;document.querySelectorAll('[data-editor-tab]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.editorTab===name)));}
const retryDeployment=document.createElement('button');retryDeployment.type='button';retryDeployment.id='retry-deployment';retryDeployment.textContent='Retry site deployment';retryDeployment.hidden=true;$('#message').after(retryDeployment);
const message=text=>{$('#message').textContent=text;};
async function api(path,body){
  if(path==='posts')return {posts:backend.list()};
  if(path.startsWith('post/')){const data=backend.open(path.slice(5));return {...data,post:{...data.post,body:displayBody(data.post.body)}};}
  if(path==='save')return backend.save({...body,body:clean(body.body)});
  if(['publish','unpublish','delete'].includes(path))return backend.mutate(path,body.id,body.revision);
  if(path==='upload'){
    const file=body.get('file');
    const type=attachmentType(file);
    return {url:`data:${type};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`,name:file.name,type};
  }
  throw new Error('Unknown editor action.');
}
function edited(){dirty=true;$('#post-state').textContent='Unsaved changes';}
function setBusy(value){busy=value;document.querySelectorAll('#post-form button,#back,#logout,#manage-gallery,#gallery-workspace button,#gallery-workspace input,#gallery-workspace select,#editor-tabs button,#cards-workspace :is(button,input,textarea),#meetings-workspace button,#meetings-workspace input,#meetings-workspace textarea').forEach(b=>b.disabled=value||b.dataset.locked==='true');$('#unpublish').hidden=!published;$('#delete').hidden=!current;}
async function task(callback){if(busy)return;retryDeployment.disabled=true;setBusy(true);message('');try{await callback();}catch(error){message(error.message);}finally{if(backend.deploymentWarning){message(backend.deploymentWarning);retryDeployment.hidden=false;backend.deploymentWarning=null;}retryDeployment.disabled=false;setBusy(false);}}
retryDeployment.addEventListener('click',()=>task(async()=>{const {deployment}=await backend.request('/deploy',{});if(deployment.status==='requested'){retryDeployment.hidden=true;message('Site redeployment started.');}else message('Changes remain saved. '+deployment.error);}));
async function library(){
  cards?.hide();gallery?.hide();meetings?.hide();selectEditorTab('news');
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
function updateAttachmentList(){ $('#attachments').hidden=!$('#attachments').children.length; }
function renderBody(body){
  showFileStatus('');
  $('#contents').innerHTML=displayBody(body);hydrateAttachments($('#contents'));
  $('#attachments').replaceChildren(...$('#contents').querySelectorAll('.editor-attachment'));
  for(const paragraph of $('#contents').querySelectorAll('p'))if(!paragraph.textContent.trim()&&!paragraph.querySelector('img,iframe,hr'))paragraph.remove();
  updateAttachmentList();
}
function postBody(){
  const holder=document.createElement('div');holder.innerHTML=$('#contents').innerHTML;
  for(const attachment of $('#attachments').children){const paragraph=document.createElement('p');paragraph.append(attachment.cloneNode(true));holder.append(paragraph);}
  return holder.innerHTML;
}
async function openPost(id){
  let post={title:'',body:''};
  current=null;revision=null;published=false;
  if(id){const data=await api(`post/${id}`);post=data.post;revision=data.revision;published=data.published;current=post.id;}
  $('#title').value=post.title;renderBody(post.body);dirty=false;savedRange=null;
  $('#post-state').textContent=published?'Published version stays live':'Unpublished draft';
  $('#library').hidden=true;$('#workspace').hidden=false;setBusy(busy);message('');$('#title').focus();
}
async function save(){
  if(!$('#title').reportValidity())throw new Error('Enter a post title.');
  const data=await api('save',{id:current,revision,title:$('#title').value,body:postBody()});
  current=data.draft.id;revision=data.revision;dirty=false;
  $('#post-state').textContent='Saved in drafts';message('Draft saved.');
}
$('#post-form').addEventListener('submit',event=>{event.preventDefault();task(save);});
$('#title').addEventListener('input',edited);$('#contents').addEventListener('input',edited);
$('#back').addEventListener('click',()=>task(async()=>{if(dirty){await save();}await library();$('#grid button').focus();}));
$('#publish').addEventListener('click',()=>task(async()=>{
  if(!confirm(published?'Publish these changes to the live post?':'Publish this post?'))return;
  if(dirty||!revision)await save();
  const result=await api('publish',{id:current,revision});revision=result.revision;published=true;renderBody(backend.open(current).post.body);$('#post-state').textContent='Publication queued';message('Published to GitHub. The live site will update when deployment finishes.');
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
$('#logout').addEventListener('click',()=>task(async()=>{if(dirty)await save();await gallery.saveIfDirty();await meetings.saveIfDirty();await cards.saveIfDirty();location.reload();}));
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
  if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openLinkDialog();return;}
  if((event.metaKey||event.ctrlKey)&&['b','i','u'].includes(event.key.toLowerCase())){
    event.preventDefault();document.execCommand({b:'bold',i:'italic',u:'underline'}[event.key.toLowerCase()]);edited();
  }
});
$('#contents').addEventListener('paste',event=>{
  event.preventDefault();document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));edited();
});
let linkRange=null,activeLink=null;
function openLinkDialog(anchor=null){
  if(busy)return;
  restoreSelection();
  const selection=getSelection();linkRange=selection.getRangeAt(0).cloneRange();
  if(linkRange.cloneContents().querySelector('.editor-attachment')){message('Select text outside an attachment to add a link.');return;}
  const node=selection.anchorNode?.nodeType===Node.ELEMENT_NODE?selection.anchorNode:selection.anchorNode?.parentElement;
  activeLink=anchor||node?.closest('a');
  if(activeLink&&(!$('#contents').contains(activeLink)||activeLink.closest('.editor-attachment')))activeLink=null;
  if(activeLink){linkRange.selectNodeContents(activeLink);}
  $('#link-text').value=activeLink?.textContent||selection.toString();
  $('#link-url').value=activeLink?.getAttribute('href')||'';
  $('#remove-link').hidden=!activeLink;$('#link-error').textContent='';
  $('#link-dialog').showModal();$('#link-url').focus();$('#link-url').select();
}
function restoreLinkRange(){
  if(!linkRange||!$('#contents').contains(linkRange.commonAncestorContainer))return;
  $('#contents').focus();const selection=getSelection();selection.removeAllRanges();
  if(linkRange&&$('#contents').contains(linkRange.commonAncestorContainer))selection.addRange(linkRange);
}
$('#insert-link').addEventListener('mousedown',event=>event.preventDefault());
$('#insert-link').addEventListener('click',()=>openLinkDialog());
$('#cancel-link').addEventListener('click',()=>$('#link-dialog').close());
$('#link-dialog').addEventListener('close',restoreLinkRange);
$('#link-form').addEventListener('submit',event=>{
  event.preventDefault();
  let url;try{url=normalizeLinkURL($('#link-url').value);}catch(error){$('#link-error').textContent=error.message;$('#link-url').focus();return;}
  const text=$('#link-text').value.trim()||linkRange?.toString()||url;
  const selectedText=linkRange?.toString(),fragment=document.createElement('div');
  if(linkRange)fragment.append(linkRange.cloneContents());
  for(const nested of fragment.querySelectorAll('a'))nested.replaceWith(...nested.childNodes);
  $('#link-dialog').close();restoreLinkRange();
  if(activeLink&&$('#contents').contains(activeLink)){
    activeLink.setAttribute('href',url);if(activeLink.textContent!==text)activeLink.textContent=text;
    const range=document.createRange();range.selectNodeContents(activeLink);range.collapse(false);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
  }else{
    const anchor=document.createElement('a');anchor.href=url;if(selectedText&&text===selectedText)anchor.append(...fragment.childNodes);else anchor.textContent=text;
    document.execCommand('insertHTML',false,anchor.outerHTML);
  }
  linkRange=null;activeLink=null;edited();
});
$('#remove-link').addEventListener('click',()=>{
  if(!activeLink)return;
  const anchor=activeLink;$('#link-dialog').close();restoreLinkRange();
  const range=document.createRange();range.selectNodeContents(anchor);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
  document.execCommand('unlink');
  if(anchor.isConnected)anchor.replaceWith(...anchor.childNodes);
  linkRange=null;activeLink=null;edited();
});
$('#attachments').addEventListener('click',event=>{
  const remove=event.target.closest('.remove-attachment');if(!remove||busy)return;
  event.preventDefault();const wrapper=remove.closest('.editor-attachment'),name=wrapper.querySelector('.attachment-name').textContent;
  wrapper.remove();updateAttachmentList();edited();message(`Removed ${name} from this draft.`);
});
$('#contents').addEventListener('click',event=>{
  const anchor=event.target.closest('a');if(anchor){event.preventDefault();openLinkDialog(anchor);}
});

$('#insert-file').addEventListener('mousedown',event=>event.preventDefault());
$('#insert-file').addEventListener('click',()=>$('#file').click());
$('#file').addEventListener('change',()=>task(async()=>{
  const file=$('#file').files[0];$('#file').value='';if(!file)return;
  showFileStatus(`Attaching ${file.name}…`);
  try{
    const form=new FormData();form.append('file',file);
    const attachment=await api('upload',form);
    const element=attachmentLink(document,attachment.url,attachment.name);
    $('#attachments').append(element);hydrateAttachments($('#attachments'));updateAttachmentList();edited();showFileStatus(`Attached ${file.name}. Save draft or Publish to keep it.`);
  }catch(error){showFileStatus(error.message);fileStatus.scrollIntoView({block:'nearest'});throw error;}
}));

gallery=mountGalleryEditor({backend,base,task,message,onBack:library});
cards=mountCardsEditor({backend,base,task,message});
meetings=mountMeetingsEditor({backend,base,task,message});
const tabs=document.createElement('nav');tabs.id='editor-tabs';tabs.setAttribute('aria-label','Editor sections');
for(const [name,label] of [['news','News'],['gallery','Gallery'],['meetings','Meetings'],['cards','Cards']]){
  const button=document.createElement('button');button.type='button';button.dataset.editorTab=name;button.textContent=label;
  button.addEventListener('click',()=>{
    if(name===activeTab)return;
    task(async()=>{
      if(dirty)await save();await gallery.saveIfDirty();await meetings.saveIfDirty();await cards.saveIfDirty();
      if(name==='news')await library();
      else {
        const sections={gallery,meetings,cards};
        await sections[name].show();
        for(const [tab,section] of Object.entries(sections))if(tab!==name)section.hide();
        $('#library').hidden=true;$('#workspace').hidden=true;
      }
      selectEditorTab(name);
    });
  });
  tabs.append(button);
}
$('main').prepend(tabs);
$('#manage-gallery').hidden=true;$('#manage-gallery').id='legacy-gallery-launch';tabs.querySelector('[data-editor-tab="gallery"]').id='manage-gallery';
await library();

}
