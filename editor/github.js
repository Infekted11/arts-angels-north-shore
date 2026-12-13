import {decrypt,encrypt,toBase64,fromBase64} from '../public/editor-crypto.js';
import {EDITOR_API} from '../public/editor-api.js';
import {GALLERY_MEDIA_PATH} from './gallery-limits.js';
import {POST_BODY_CHARS,POST_DRAFT_PATH} from './post-limits.js';
export const REPO='Infekted11/arts-angels-north-shore';
const BRANCH='main',encoder=new TextEncoder(),decoder=new TextDecoder();
const encode=value=>toBase64(encoder.encode(typeof value==='string'?value:JSON.stringify(value,null,2)+'\n'));
export class GitHubPosts {
  #session='';
  constructor({key,seed,clean,endpoint=EDITOR_API}){this.endpoint=endpoint;this.key=key;this.seed=seed;this.clean=clean;this.drafts=new Map();this.live=new Map(seed.map(p=>[p.id,p]));this.tree=new Map();}
  async request(path,body,method=body?'POST':'GET'){
    const response=await fetch(`${this.endpoint}${path}`,{method,headers:{'Content-Type':'application/json',Authorization:`Bearer ${this.#session}`},...(body?{body:JSON.stringify(body)}:{})});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'The publishing service could not complete this request. Your changes remain in the editor.');
    return data;
  }
  async stageGalleryBlob(path, content) {
    this.requireConnection();
    const prepared={encoding:GALLERY_MEDIA_PATH.test(path)?'utf-8':'base64',content};
    const response=await fetch(`${this.endpoint}/gallery/upload?path=${encodeURIComponent(path)}`,{method:'POST',headers:{'Content-Type':'application/vnd.aans.github-blob+json',Authorization:`Bearer ${this.#session}`},body:JSON.stringify(prepared)});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'Photo upload failed. Your changes remain in the editor.');
    return data;
  }
  async stagePostBlob(path,content){
    this.requireConnection();
    return this.request(`/post/upload?path=${encodeURIComponent(path)}`,{encoding:POST_DRAFT_PATH.test(path)?'utf-8':'base64',content});
  }
  async connect(session){
    if(!session)throw new Error('Sign in to continue.');this.#session=session;
    try{await this.refresh();}catch(error){this.#session='';throw error;}
  }
  requireConnection(){if(!this.#session)throw new Error('Sign in again to save drafts or publish changes.');}
  async snapshot(){const data=await this.request('/snapshot');return {...data,files:new Map(data.files)};}
  async readBlob(sha){
    const blob=await this.request(`/blob/${sha}`);
    const bytes=fromBase64(blob.content.replace(/\s/g,''));
    return JSON.parse(decoder.decode(bytes));
  }
  async refresh(){
    this.requireConnection();const snapshot=await this.snapshot();
    const live=new Map(this.seed.filter(p=>snapshot.files.has(`posts/${p.source}`)).map(p=>[p.id,p]));
    const drafts=new Map();
    for(const [path,sha] of snapshot.files){
      if(/^posts\/[^/]+\.json$/.test(path)){
        const post=await this.readBlob(sha);
        if(post.unpublished||post.deleted)live.delete(post.id);else live.set(post.id,post);
      }
      if(/^drafts\/[^/]+\.json$/.test(path)){
        const id=path.slice(7,-5);
        const post=await decrypt(await this.readBlob(sha),this.key,`aans:draft:${id}`);
        if(post.id!==id)throw new Error('Draft identity could not be verified.');
        drafts.set(id,{post,revision:sha});
      }
    }
    this.live=live;this.drafts=drafts;this.tree=snapshot.files;
  }
  async commit(message,changes,expected){
    this.requireConnection();
    for(const change of changes)if(!Object.hasOwn(expected,change.path))expected[change.path]=this.tree.get(change.path)||null;
    const result=await this.request('/commit',{message,changes,expected});
    for(const [path,sha] of result.files){if(sha)this.tree.set(path,sha);else this.tree.delete(path);}
    if(result.deployment?.status==='failed')this.deploymentWarning='Changes are saved, but site redeployment could not start. '+result.deployment.error+' Use Retry site deployment.';
    return {...result,files:new Map(result.files)};
  }
  list(){
    const all=new Map([...this.live].map(([id,p])=>[id,{...p,published:true,hasDraft:false}]));
    for(const [id,{post}] of this.drafts){const live=this.live.get(id);all.set(id,{...post,published:!!live,hasDraft:!live||live.updatedAt!==post.updatedAt});}
    return [...all.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  }
  open(id){const draft=this.drafts.get(id),live=this.live.get(id);if(!draft&&!live)throw new Error('Post not found.');return {post:draft?.post||live,revision:draft?.revision||null,published:!!live};}
  async save(input){
    this.requireConnection();
    const previous=input.id?this.open(input.id).post:null;
    const title=input.title?.trim();if(!title||title.length>250)throw new Error('Enter a title of 250 characters or fewer.');
    if(typeof input.body!=='string'||input.body.length>POST_BODY_CHARS)throw new Error('This post is too large. Use fewer attachments.');
    const id=previous?.id||crypto.randomUUID(),now=new Date().toISOString();
    const draft={id,title,body:this.clean(input.body),excerpt:'',author:previous?.author||'Arts Angels',date:previous?.date||now.slice(0,10),url:previous?.url||`/${now.slice(0,10).replaceAll('-','/')}/${id}/`,source:previous?.source||`${id}.json`,updatedAt:now};
    const path=`drafts/${id}.json`;
    const expected={[path]:input.revision||null,[`posts/${id}.json`]:this.tree.get(`posts/${id}.json`)||null};
    if(previous?.source?.endsWith('.md'))expected[`posts/${previous.source}`]=this.tree.get(`posts/${previous.source}`)||null;
    const envelope=JSON.stringify(await encrypt(draft,this.key,`aans:draft:${id}`));
    const staged=await this.stagePostBlob(path,envelope);
    const result=await this.commit('Save encrypted blog draft',[staged],expected);
    const revision=result.files.get(path);this.drafts.set(id,{post:draft,revision});return {draft,revision};
  }
  async mutate(action,id,revision){
    this.requireConnection();const original=this.live.get(id),entry=this.drafts.get(id),draftPath=`drafts/${id}.json`,postPath=`posts/${id}.json`;
    const expected={[draftPath]:entry?.revision||null,[postPath]:this.tree.get(postPath)||null};
    if(original?.source?.endsWith('.md'))expected[`posts/${original.source}`]=this.tree.get(`posts/${original.source}`)||null;
    if(action==='publish'){
      if(!entry||entry.revision!==revision)throw new Error('Save the latest draft before publishing.');
      const post={...entry.post};const doc=new DOMParser().parseFromString(this.clean(post.body),'text/html');const uploads=[];
      for(const element of doc.querySelectorAll('img[src^="data:"],a[href^="data:"]')){
        const attribute=element.tagName==='IMG'?'src':'href';
        const match=element.getAttribute(attribute).match(/^data:(image\/(?:png|jpeg|gif|webp)|application\/pdf|text\/plain|application\/vnd.openxmlformats-officedocument.wordprocessingml.document);base64,([a-zA-Z0-9+/=]+)$/);
        if(!match)throw new Error('Unsupported attachment.');
        const ext={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','application/pdf':'pdf','text/plain':'txt','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'}[match[1]];
        const path=`uploads/${id}/${crypto.randomUUID()}.${ext}`;uploads.push(await this.stagePostBlob(`public/${path}`,match[2]));element.setAttribute(attribute,`/${path}`);
      }
      post.body=doc.body.innerHTML;post.excerpt=(doc.body.textContent||'').replace(/\s+/g,' ').trim().slice(0,220);
      const usedFiles=new Set([...doc.querySelectorAll('a[href],img[src]')].map(element=>element.getAttribute('href')||element.getAttribute('src')));
      const removedUploads=[...this.tree.keys()].filter(path=>path.startsWith(`public/uploads/${id}/`)&&!usedFiles.has('/'+path.slice(7))).map(path=>({path,content:null}));
      const result=await this.commit('Publish blog post',[...uploads,...removedUploads,{path:postPath,content:encode(post)},{path:draftPath,content:encode(await encrypt(post,this.key,`aans:draft:${id}`))}],expected);
      this.live.set(id,post);this.drafts.set(id,{post,revision:result.files.get(draftPath)});return {revision:result.files.get(draftPath),commit:result.commit};
    }
    if(action==='unpublish'){
      if(!original)throw new Error('Post is not published.');
      const draft=entry?.post||original;
      const result=await this.commit('Unpublish blog post',[{path:postPath,content:encode({id,unpublished:true})},...(!entry?[{path:draftPath,content:encode(await encrypt(draft,this.key,`aans:draft:${id}`))}]:[])],expected);
      this.live.delete(id);if(!entry)this.drafts.set(id,{post:draft,revision:result.files.get(draftPath)});return {revision:this.drafts.get(id).revision,commit:result.commit};
    }
    if(action==='delete'){
      const paths=[postPath,draftPath,...[...this.tree.keys()].filter(path=>path.startsWith(`public/uploads/${id}/`))];
      const source=original?.source||entry?.post.source;
      if(source?.endsWith('.md')){paths.push(`posts/${source}`);expected[`posts/${source}`]=this.tree.get(`posts/${source}`)||null;}
      const result=await this.commit('Delete blog post',paths.map(path=>({path,content:null})),expected);
      this.live.delete(id);this.drafts.delete(id);return {commit:result?.commit};
    }
    throw new Error('Unknown action.');
  }
}
