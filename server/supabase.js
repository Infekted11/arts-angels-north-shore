import {verifier,createSession,verifySession,validateChanges} from './security.js';
const origins=new Set(['https://artsangelsns.org','https://infekted11.github.io']);
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',pdf:'application/pdf',txt:'text/plain',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function createSupabaseEditor(env,fetcher=fetch){
  const endpoint=env.SUPABASE_URL,headers={apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`};
  async function db(path,body){
    const response=await fetcher(`${endpoint}/rest/v1/${path}`,{method:body?'POST':'GET',headers:{...headers,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    if(!response.ok){const data=await response.text();if(data.includes('EDITOR_CONFLICT'))throw fail('This post changed in another window. Reopen it before saving.',409);throw fail('The editor database is unavailable. Your changes remain in the editor.',503);}
    return response.status===204?null:response.json();
  }
  async function files(){
    const all=[];let offset=0;
    while(true){const page=await db(`editor_files?select=path,sha&order=path&limit=500&offset=${offset}`);all.push(...page);if(page.length<500)return all;offset+=500;}
  }
  async function read(sha){
    const rows=await db(`editor_files?sha=eq.${sha}&select=path,content&limit=1`);
    if(!rows.length)throw fail('File not found.',404);
    if(rows[0].content!==null)return {content:rows[0].content};
    const response=await fetcher(`${endpoint}/storage/v1/object/editor-assets/${sha}`,{headers});
    if(!response.ok)throw fail('Attachment is unavailable.',503);
    const data=new Uint8Array(await response.arrayBuffer());let text='';for(let i=0;i<data.length;i+=32768)text+=String.fromCharCode(...data.subarray(i,i+32768));
    return {content:btoa(text)};
  }
  return async request=>{
    const url=new URL(request.url),path=url.pathname.replace(/^(?:\/functions\/v1)?\/editor(?=\/|$)/,'');
    const origin=request.headers.get('Origin'),allowed=origins.has(origin)||(env.ENVIRONMENT==='test'&&origin==='http://localhost:4173');
    const cors={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin',...(allowed?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-editor-session'}:{})};
    const json=(value,status=200)=>Response.json(value,{status,headers:cors});
    try{
      if(origin&&!allowed)return json({error:'Origin is not allowed.'},403);
      if(request.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
      if(!env.AUTH_VERIFIER||!env.SESSION_SECRET||!endpoint||!env.SUPABASE_SERVICE_ROLE_KEY)return json({error:'Editor publishing has not been configured.'},503);
      // The only public data is the published catalog and attachments referenced by it.
      if(path==='/published'&&request.method==='GET'){
        const rows=await files(),posts=[];
        for(const row of rows.filter(f=>/^posts\/[^/]+\.json$/.test(f.path))){const post=JSON.parse(new TextDecoder().decode(bytes((await read(row.sha)).content)));if(!post.unpublished&&!post.deleted)posts.push(post);}
        return json({posts,assets:rows.filter(f=>f.path.startsWith('public/uploads/')&&posts.some(p=>p.body.includes('/'+f.path.slice(7)))).map(f=>({path:f.path.slice(7),sha:f.sha}))});
      }
      if(path.startsWith('/asset/')&&request.method==='GET'){
        const name=decodeURIComponent(path.slice(7));if(!/^uploads\/[a-zA-Z0-9_-]{1,160}\/[a-f0-9-]{36}\.(png|jpg|jpeg|gif|webp|pdf|txt|docx)$/.test(name))throw fail('File not found.',404);
        const rows=await db(`editor_files?path=eq.${encodeURIComponent('public/'+name)}&select=sha&limit=1`);if(!rows.length)throw fail('File not found.',404);
        let referenced=false;for(const f of (await files()).filter(f=>/^posts\/[^/]+\.json$/.test(f.path))){const p=JSON.parse(new TextDecoder().decode(bytes((await read(f.sha)).content)));if(!p.unpublished&&!p.deleted&&p.body.includes('/'+name))referenced=true;}if(!referenced)throw fail('File not found.',404);
        return new Response(bytes((await read(rows[0].sha)).content),{headers:{...cors,'Content-Type':mime[name.split('.').pop()],'Content-Disposition':'inline'}});
      }
      if(path==='/login'&&request.method==='POST'){
        const ip=(request.headers.get('x-forwarded-for')||'unknown').split(',')[0].trim();
        const attempt_key=await verifier(ip);
        if(!await db('rpc/editor_login_allowed',{attempt_key}))throw fail('Too many sign-in attempts. Please wait a minute.',429);
        const raw=await request.text();if(raw.length>1000)throw fail('Invalid sign-in.');
        const {proof}=JSON.parse(raw);
        if(typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof)||await verifier(proof)!==env.AUTH_VERIFIER)throw fail('Incorrect password.',401);
        return json({session:await createSession(env.SESSION_SECRET)});
      }
      if(!await verifySession(request.headers.get('x-editor-session'),env.SESSION_SECRET))throw fail('Your session expired. Sign in again to continue.',401);
      if(path==='/snapshot'&&request.method==='GET')return json({files:(await files()).map(f=>[f.path,f.sha])});
      if(/^\/blob\/[a-f0-9]{40}$/.test(path)&&request.method==='GET')return json(await read(path.slice(6)));
      if(path==='/commit'&&request.method==='POST'){
        if(Number(request.headers.get('Content-Length'))>18000000)throw fail('Post is too large.',413);
        const raw=await request.text();if(raw.length>18000000)throw fail('Post is too large.',413);
        const {changes,expected}=JSON.parse(raw);validateChanges(changes,expected);
        const prepared=[];
        for(const change of changes){
          if(change.content===null){prepared.push({path:change.path,sha:null});continue;}
          const data=bytes(change.content),sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',data)),x=>x.toString(16).padStart(2,'0')).join('');
          const asset=change.path.startsWith('public/uploads/');
          if(asset){const response=await fetcher(`${endpoint}/storage/v1/object/editor-assets/${sha}`,{method:'POST',headers:{...headers,'Content-Type':'application/octet-stream','x-upsert':'true'},body:data});if(!response.ok)throw fail('Attachment upload failed. Your changes remain in the editor.',503);}
          prepared.push({path:change.path,sha,content:asset?null:change.content});
        }
        const result=await db('rpc/editor_commit',{changes:prepared,expected});
        let deployment='scheduled';
        if(changes.some(c=>c.path.startsWith('posts/'))&&env.GITHUB_BUILD_TOKEN){
          try{const response=await fetcher('https://api.github.com/repos/Infekted11/arts-angels-north-shore/actions/workflows/pages.yml/dispatches',{method:'POST',headers:{Authorization:`Bearer ${env.GITHUB_BUILD_TOKEN}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},body:JSON.stringify({ref:'main'})});if(response.ok)deployment='queued';}catch{/* Scheduled build retries publication without rolling back a successful save. */}
        }
        return json({...result,deployment});
      }
      throw fail('Not found.',404);
    }catch(error){return json({error:error instanceof SyntaxError?'Invalid request.':error.message||'Unable to complete the request.'},error.status||400);}
  };
}
