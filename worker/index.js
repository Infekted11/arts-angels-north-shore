import {validateCards} from '../public/cards-model.js';
import {validateMeetings} from '../public/meetings-model.js';
import {validateGalleryCategories} from '../public/gallery-model.js';
import {GALLERY_PHOTO_BYTES,GALLERY_MEDIA_PATH,GALLERY_IMAGE_PATH} from '../editor/gallery-limits.js';
import {galleryUploadStream,preparedGalleryUploadStream} from './gallery-upload.js';
import {POST_FILE_BYTES,POST_DRAFT_WIRE_BYTES,POST_DRAFT_PATH,POST_FILE_PATH} from '../editor/post-limits.js';
const REPO='Infekted11/arts-angels-north-shore',BRANCH='main';
const ORIGINS=new Set(['https://artsangelsns.org','https://infekted11.github.io']);
const encoder=new TextEncoder();
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
const base64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
const unbase64=s=>{
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(s);
  const binary=atob(s),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
};
export async function verifier(proof){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(proof))));}
const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
async function hmacKey(secret){return crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
export async function createSession(secret,now=Date.now()){
  const value=`${now+60*60*1000}.${hex(crypto.getRandomValues(new Uint8Array(24)))}`;
  return `${value}.${base64(new Uint8Array(await crypto.subtle.sign('HMAC',await hmacKey(secret),encoder.encode(value))))}`;
}
export async function verifySession(token,secret,now=Date.now()){
  if(!secret||typeof token!=='string')return false;
  const [expires,nonce,signature,...extra]=token.split('.');
  if(extra.length||!/^\d+$/.test(expires)||!/^[a-f0-9]{48}$/.test(nonce||'')||Number(expires)<=now||Number(expires)>now+60*60*1000)return false;
  try{return await crypto.subtle.verify('HMAC',await hmacKey(secret),unbase64(signature),encoder.encode(`${expires}.${nonce}`));}catch{return false;}
}
function allowedPath(path,content){
  if(typeof path!=='string')return false;
  if(path==='gallery/draft.json'||path==='public/gallery/photos.json'||path==='cards/draft.json'||path==='meetings/draft.json'||path==='public/cards.json'||path==='public/meetings.json')return true;
  if(GALLERY_MEDIA_PATH.test(path))return true;
  if(/^drafts\/[a-zA-Z0-9_-]{1,160}\.json$/.test(path))return true;
  if(/^posts\/[a-zA-Z0-9_-]{1,160}\.json$/.test(path))return true;
  if(/^posts\/[a-zA-Z0-9_-]{1,160}\.md$/.test(path))return content===null;
  return /^public\/uploads\/[a-zA-Z0-9_-]{1,160}\/[a-f0-9-]{36}\.(png|jpg|jpeg|gif|webp|pdf|txt|docx|ppt|pptx)$/.test(path);
}
export function validateChanges(changes,expected){
  if(!Array.isArray(changes)||!changes.length||changes.length>200||changes.length>30&&!changes.every(c=>c&&[GALLERY_MEDIA_PATH.test(c.path),GALLERY_IMAGE_PATH.test(c.path),c.path==='gallery/draft.json',c.path==='public/gallery/photos.json'].some(Boolean))||!expected||typeof expected!=='object'||Array.isArray(expected))throw new Error('Invalid changes.');
  const seen=new Set();
  for(const change of changes){
    if(!change||!allowedPath(change.path,change.content)||seen.has(change.path))throw new Error('Only news, meetings, gallery photos, encrypted drafts and attachments can be changed.');
    seen.add(change.path);
    if(!Object.hasOwn(expected,change.path))throw new Error('A revision is required for every changed file.');
    if(change.sha!==undefined){
      if(change.content!==undefined||!(GALLERY_MEDIA_PATH.test(change.path)||GALLERY_IMAGE_PATH.test(change.path)||POST_DRAFT_PATH.test(change.path)||POST_FILE_PATH.test(change.path))||!/^[a-f0-9]{40}$/.test(change.sha)||typeof change.receipt!=='string')throw new Error('Invalid staged upload.');
      continue;
    }
    if(change.content===null){if(change.path==='gallery/draft.json'||change.path==='public/gallery/photos.json'||change.path==='cards/draft.json'||change.path==='meetings/draft.json'||change.path==='public/cards.json'||change.path==='public/meetings.json')throw new Error('Save an empty catalog instead of deleting it.');continue;}
    if(typeof change.content!=='string'||change.content.length>17000000||!/^[A-Za-z0-9+/]*={0,2}$/.test(change.content))throw new Error('Invalid file contents.');
    if(change.path.endsWith('.json')){
      let value;try{value=JSON.parse(new TextDecoder().decode(unbase64(change.content)));}catch{throw new Error('Invalid JSON file.');}
      if(change.path.startsWith('drafts/')||change.path==='gallery/draft.json'||change.path==='cards/draft.json'||change.path==='meetings/draft.json'||GALLERY_MEDIA_PATH.test(change.path)){
        if(value.version!==1||typeof value.iv!=='string'||unbase64(value.iv).length!==12||typeof value.data!=='string'||value.data.length<24||!/^[A-Za-z0-9+/]+={0,2}$/.test(value.data))throw new Error('Drafts must be encrypted.');
      }else if(change.path==='public/cards.json'){
        validateCards(value);
      }else if(change.path==='public/meetings.json'){
        validateMeetings(value);
      }else if(change.path==='public/gallery/photos.json'){
        if(value?.version!==1||!Array.isArray(value.photos)||value.photos.length>200)throw new Error('Invalid gallery.');
        const categories=validateGalleryCategories(value.categories),categoryIds=new Set(categories.map(category=>category.id));
        const ids=new Set();
        for(const photo of value.photos){
          if(!photo||typeof photo.id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(photo.id)||ids.has(photo.id)||typeof photo.alt!=='string'||!photo.alt.trim()||photo.alt.length>500||typeof photo.src!=='string'||!/^\/(?:assets\/[A-Za-z0-9_-]+|uploads\/gallery\/[a-f0-9-]{36})\.(?:png|jpe?g|gif|webp)$/.test(photo.src))throw new Error('Invalid gallery photo.');
          ids.add(photo.id);
          if(photo.categoryId!==undefined&&!categoryIds.has(photo.categoryId))throw new Error('Move photos out of a category before deleting it.');
        }
      }else{
        const id=change.path.slice(6,-5);
        if(value.id!==id)throw new Error('Post identity does not match its filename.');
        if(value.unpublished===true||value.deleted===true)continue;
        if(typeof value.title!=='string'||!value.title.trim()||value.title.length>250||typeof value.body!=='string'||/(?:src|href)=["']data:/i.test(value.body)||typeof value.url!=='string'||!/^\/[0-9]{4}\/(?:[a-zA-Z0-9_-]+\/)+$/.test(value.url)||!/^\d{4}-\d{2}-\d{2}$/.test(value.date||''))throw new Error('Invalid published post.');
      }
    }
  }
  for(const [path,sha] of Object.entries(expected))if(!allowedPath(path,null)||!(sha===null||typeof sha==='string'&&/^[a-f0-9]{40}$/.test(sha)))throw new Error('Invalid file revision.');
}
export function createWorker(fetchGitHub=fetch){
  return {async fetch(request,env){
    const origin=request.headers.get('Origin');
    const allowed=ORIGINS.has(origin)||(env.ENVIRONMENT==='test'&&origin==='http://localhost:4173');
    const headers={'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin',...(allowed?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600'}:{})};
    const json=(value,status=200)=>Response.json(value,{status,headers});
    if(!allowed)return json({error:'Origin is not allowed.'},403);
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(!env.AUTH_VERIFIER||!env.SESSION_SECRET||!env.GITHUB_TOKEN||!env.LOGIN_LIMITER)return json({error:'Editor publishing has not been configured.'},503);
    const path=new URL(request.url).pathname;
    try{
      if(path==='/login'&&request.method==='POST'){
        const {success}=await env.LOGIN_LIMITER.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'});
        if(!success)return json({error:'Too many sign-in attempts. Please wait a minute.'},429);
        const raw=await request.text();if(raw.length>1000)return json({error:'Invalid sign-in.'},400);
        const {proof}=JSON.parse(raw);
        if(typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof)||!equal(await verifier(proof),env.AUTH_VERIFIER))return json({error:'Incorrect password.'},401);
        return json({session:await createSession(env.SESSION_SECRET)});
      }
      if(!await verifySession(request.headers.get('Authorization')?.replace(/^Bearer /,''),env.SESSION_SECRET))return json({error:'Your session expired. Sign in again to continue.'},401);
      const github=async(path,body,method=body?'POST':'GET')=>{
        const response=await fetchGitHub(`https://api.github.com/repos/${REPO}${path}`,{method,headers:{Authorization:`Bearer ${env.GITHUB_TOKEN}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json','User-Agent':'Arts-Angels-Editor'},...(body?{body:JSON.stringify(body)}:{})});
        if(!response.ok){const error=new Error([409,422].includes(response.status)?'This post changed in another window. Reopen it before saving.':'GitHub could not complete this request. Your changes remain in the editor.');error.status=[409,422].includes(response.status)?409:502;throw error;}
        return response.json();
      };
      const receiptFor=async(path,sha)=>base64(new Uint8Array(await crypto.subtle.sign('HMAC',await hmacKey(env.SESSION_SECRET),encoder.encode(`${path}\n${sha}`))));
      const deploy=async()=>{
        try{
          const response=await fetchGitHub(`https://api.github.com/repos/${REPO}/dispatches`,{method:'POST',headers:{Authorization:`Bearer ${env.GITHUB_TOKEN}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json','User-Agent':'Arts-Angels-Editor'},body:JSON.stringify({event_type:"editor-publish"})});
          if(!response.ok)return {status:'failed',error:`GitHub rejected the deployment request (${response.status}).`};
          return {status:'requested'};
        }catch{return {status:'failed',error:'Unable to reach GitHub to start deployment.'};}
      };
      if(path==='/deploy'&&request.method==='POST')return json({deployment:await deploy()});
      if((path==='/gallery/upload'||path==='/post/upload')&&request.method==='POST'){
        const target=new URL(request.url).searchParams.get('path')||'';
        const postUpload=path==='/post/upload',privatePart=postUpload?POST_DRAFT_PATH.test(target):GALLERY_MEDIA_PATH.test(target);
        if(!privatePart&&!(postUpload?POST_FILE_PATH.test(target):GALLERY_IMAGE_PATH.test(target)))throw new Error('Invalid upload path.');
        const prepared=postUpload||request.headers.get('Content-Type')==='application/vnd.aans.github-blob+json';
        const limit=postUpload?(privatePart?POST_DRAFT_WIRE_BYTES:Math.ceil(POST_FILE_BYTES/3)*4+128):(privatePart?8*1024*1024:Math.ceil(GALLERY_PHOTO_BYTES/3)*4)+128;
        if(Number(request.headers.get('Content-Length'))>limit)return json({error:privatePart?'This draft is too large. Use fewer attachments.':'Each file must be 20 MB or smaller.'},413);
        if(prepared&&(!request.headers.has('Content-Length')||!Number.isSafeInteger(Number(request.headers.get('Content-Length')))))return json({error:'Upload request size is missing. Please reload the editor.'},411);
        const stream=prepared?await preparedGalleryUploadStream(request.body,{privatePart}):galleryUploadStream(request.body,{privatePart,legacy:privatePart&&!request.headers.get('Content-Type')?.startsWith('application/json'),limit});
        const uploaded=await fetchGitHub(`https://api.github.com/repos/${REPO}/git/blobs`,{method:'POST',headers:{Authorization:`Bearer ${env.GITHUB_TOKEN}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json','User-Agent':'Arts-Angels-Editor'},body:stream,duplex:'half'});
        if(!uploaded.ok)throw new Error('GitHub could not upload this file. Try again.');
        const response=await uploaded.json();
        return json({path:target,sha:response.sha,receipt:await receiptFor(target,response.sha)});
      }
      const snapshot=async()=>{
        const ref=await github(`/git/ref/heads/${BRANCH}`),commit=await github(`/git/commits/${ref.object.sha}`),tree=await github(`/git/trees/${commit.tree.sha}?recursive=1`);
        if(tree.truncated)throw new Error('Repository listing was incomplete. No changes were made.');
        return {head:ref.object.sha,treeSha:commit.tree.sha,files:tree.tree.filter(f=>f.type==='blob').map(f=>[f.path,f.sha])};
      };
      if(path==='/snapshot'&&request.method==='GET')return json(await snapshot());
      if(/^\/blob\/[a-f0-9]{40}$/.test(path)&&request.method==='GET'){
        const response=await fetchGitHub(`https://api.github.com/repos/${REPO}/git/blobs/${path.slice(6)}`,{headers:{Authorization:`Bearer ${env.GITHUB_TOKEN}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Arts-Angels-Editor'}});
        if(!response.ok)return json({error:'Unable to load this saved image or draft.'},502);
        return new Response(response.body,{status:200,headers});
      }
      if(path==='/commit'&&request.method==='POST'){
        if(Number(request.headers.get('Content-Length'))>18000000)return json({error:'Post is too large.'},413);
        const raw=await request.text();if(raw.length>18000000)return json({error:'Post is too large.'},413);
        const {changes,expected,message}=JSON.parse(raw);validateChanges(changes,expected);
        for(const change of changes)if(change.sha!==undefined&&!equal(change.receipt,await receiptFor(change.path,change.sha)))throw new Error('Invalid upload receipt. Upload this file again.');
        const current=await snapshot(),files=new Map(current.files);
        for(const [path,sha] of Object.entries(expected))if((files.get(path)||null)!==sha)return json({error:'This post changed in another window. Reopen it before saving.'},409);
        const tree=[];
        for(const change of changes){
          if(change.content===null&&!files.has(change.path))continue;
          const sha=change.sha??(change.content===null?null:(await github('/git/blobs',{content:change.content,encoding:'base64'})).sha);
          tree.push({path:change.path,mode:'100644',type:'blob',sha});
        }
        if(!tree.length)return json({files:[]});
        const nextTree=await github('/git/trees',{base_tree:current.treeSha,tree});
        const commit=await github('/git/commits',{message:['Save encrypted blog draft','Publish blog post','Unpublish blog post','Delete blog post','Save encrypted gallery draft','Publish gallery','Save encrypted meeting draft','Publish meeting','Unpublish meeting','Delete meeting','Publish cards','Save encrypted cards draft'].includes(message)?message:'Update blog post',tree:nextTree.sha,parents:[current.head]});
        await github(`/git/refs/heads/${BRANCH}`,{sha:commit.sha,force:false},'PATCH');
        const publicChange=changes.some(change=>change.path.startsWith('posts/')||change.path==='public/gallery/photos.json'||change.path==='public/cards.json'||change.path==='public/meetings.json');
        return json({commit:commit.sha,files:tree.map(item=>[item.path,item.sha]),...(publicChange?{deployment:await deploy()}:{})});
      }
      return json({error:'Not found.'},404);
    }catch(error){return json({error:error instanceof SyntaxError?'Invalid request.':error.message||'Unable to complete the request.'},error.status||400);}
  }};
}
export default createWorker();
