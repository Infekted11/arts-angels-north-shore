import {decrypt,encrypt,toBase64} from '../public/editor-crypto.js';
export const REPO='Infekted11/arts-angels-north-shore';
const BRANCH='main',encoder=new TextEncoder(),decoder=new TextDecoder();
const encode=value=>toBase64(encoder.encode(typeof value==='string'?value:JSON.stringify(value,null,2)+'\n'));
export class GitHubPosts {
  #token='';
  constructor({key,seed,clean}){this.key=key;this.seed=seed;this.clean=clean;this.drafts=new Map();this.live=new Map(seed.map(p=>[p.id,p]));this.tree=new Map();}
  async request(path,body,method=body?'POST':'GET'){
    const response=await fetch(`https://api.github.com/repos/${REPO}${path}`,{method,headers:{Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28',...(this.#token?{Authorization:`Bearer ${this.#token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
    if(!response.ok){
      if(response.status===401||response.status===403)throw new Error('GitHub access was denied. Check your token and its Contents read/write permission.');
      if([409,422].includes(response.status))throw new Error('The repository changed in another window. Reopen the post before saving again.');
      throw new Error(`GitHub request failed (${response.status}). Your changes are still in this window.`);
    }
    return response.status===204?{}:response.json();
  }
  async connect(token){
    if(!token.trim())throw new Error('Enter a GitHub token.');
    this.#token=token.trim();
    try{await this.refresh();}catch(error){this.#token='';throw error;}
  }
  requireConnection(){if(!this.#token)throw new Error('Connect GitHub above to save drafts or publish changes.');}
  async snapshot(){
    const ref=await this.request(`/git/ref/heads/${BRANCH}`);
    const commit=await this.request(`/git/commits/${ref.object.sha}`);
    const tree=await this.request(`/git/trees/${commit.tree.sha}?recursive=1`);
    if(tree.truncated)throw new Error('Repository listing was incomplete. No changes were made.');
    return {head:ref.object.sha,treeSha:commit.tree.sha,files:new Map(tree.tree.filter(f=>f.type==='blob').map(f=>[f.path,f.sha]))};
  }
  async readBlob(sha){
    const blob=await this.request(`/git/blobs/${sha}`);
    const bytes=Uint8Array.from(atob(blob.content.replace(/\s/g,'')),c=>c.charCodeAt(0));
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
    this.requireConnection();const snapshot=await this.snapshot();
    for(const [path,sha] of Object.entries(expected))if((snapshot.files.get(path)||null)!==sha)throw new Error('This post changed in another window. Reopen it before saving.');
    const tree=[];
    for(const change of changes){
      let sha=null;
      if(change.content!==null){const blob=await this.request('/git/blobs',{content:change.content,encoding:'base64'});sha=blob.sha;}
      else if(!snapshot.files.has(change.path))continue;
      tree.push({path:change.path,mode:'100644',type:'blob',sha});
    }
    if(!tree.length)return;
    const nextTree=await this.request('/git/trees',{base_tree:snapshot.treeSha,tree});
    const commit=await this.request('/git/commits',{message,tree:nextTree.sha,parents:[snapshot.head]});
    await this.request(`/git/refs/heads/${BRANCH}`,{sha:commit.sha,force:false},'PATCH');
    // Never retry a rejected branch update: another editor may have changed the post.
    for(const item of tree){if(item.sha)this.tree.set(item.path,item.sha);else this.tree.delete(item.path);}
    return {commit:commit.sha,files:new Map(tree.map(f=>[f.path,f.sha]))};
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
    if(typeof input.body!=='string'||input.body.length>12000000)throw new Error('This post is too large. Use fewer attachments.');
    const id=previous?.id||crypto.randomUUID(),now=new Date().toISOString();
    const draft={id,title,body:this.clean(input.body),excerpt:'',author:previous?.author||'Arts Angels',date:previous?.date||now.slice(0,10),url:previous?.url||`/${now.slice(0,10).replaceAll('-','/')}/${id}/`,source:previous?.source||`${id}.json`,updatedAt:now};
    const path=`drafts/${id}.json`;
    const expected={[path]:input.revision||null,[`posts/${id}.json`]:this.tree.get(`posts/${id}.json`)||null};
    if(previous?.source?.endsWith('.md'))expected[`posts/${previous.source}`]=this.tree.get(`posts/${previous.source}`)||null;
    const result=await this.commit('Save encrypted blog draft',[{path,content:encode(await encrypt(draft,this.key,`aans:draft:${id}`))}],expected);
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
        const path=`uploads/${id}/${crypto.randomUUID()}.${ext}`;uploads.push({path:`public/${path}`,content:match[2]});element.setAttribute(attribute,`/${path}`);
      }
      post.body=doc.body.innerHTML;post.excerpt=(doc.body.textContent||'').replace(/\s+/g,' ').trim().slice(0,220);
      const result=await this.commit('Publish blog post',[...uploads,{path:postPath,content:encode(post)},{path:draftPath,content:encode(await encrypt(post,this.key,`aans:draft:${id}`))}],expected);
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
