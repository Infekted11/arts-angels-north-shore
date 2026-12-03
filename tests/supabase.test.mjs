import test from 'node:test';
import assert from 'node:assert/strict';
import {createSupabaseEditor} from '../server/supabase.js';
import {createSession,verifier} from '../server/security.js';
const env={SUPABASE_URL:'https://database.test',SUPABASE_SERVICE_ROLE_KEY:'server-only-key',AUTH_VERIFIER:await verifier('a'.repeat(64)),SESSION_SECRET:'test-session-secret',ENVIRONMENT:'test'};
function mockDatabase(){
  const rows=new Map(),assets=new Map();let attempts=0;
  const fetcher=async(url,options={})=>{
    assert.equal(new Headers(options.headers).get('apikey'),env.SUPABASE_SERVICE_ROLE_KEY);
    const u=new URL(url),body=options.body&&typeof options.body==='string'?JSON.parse(options.body):null;
    if(u.pathname.includes('/storage/')){const sha=u.pathname.split('/').pop();if(options.method==='POST'){assets.set(sha,options.body);return Response.json({});}return new Response(assets.get(sha));}
    if(u.pathname.endsWith('/rpc/editor_login_allowed'))return Response.json(++attempts<=5);
    if(u.pathname.endsWith('/rpc/editor_commit')){
      for(const [path,sha] of Object.entries(body.expected))if((rows.get(path)?.sha||null)!==sha)return new Response('EDITOR_CONFLICT',{status:409});
      for(const c of body.changes){if(c.sha)rows.set(c.path,c);else rows.delete(c.path);}
      return Response.json({files:body.changes.map(c=>[c.path,c.sha])});
    }
    let values=[...rows.values()];for(const key of ['path','sha'])if(u.searchParams.has(key))values=values.filter(r=>r[key]===u.searchParams.get(key).slice(3));
    return Response.json(values.slice(Number(u.searchParams.get('offset')||0),Number(u.searchParams.get('offset')||0)+Number(u.searchParams.get('limit')||500)));
  };
  const handler=createSupabaseEditor(env,fetcher);
  const request=async(path,body,session,origin='http://localhost:4173')=>handler(new Request('https://edge.test/functions/v1/editor'+path,{method:body?'POST':'GET',headers:{Origin:origin,...(session?{'x-editor-session':session}:{})},...(body?{body:JSON.stringify(body)}:{})}));
  return {request,rows};
}
test('Supabase enforces password proof, session, origin and persistent rate limit',async()=>{
  const {request}=mockDatabase();
  assert.equal((await request('/login',{proof:'b'.repeat(64)})).status,401);
  const login=await request('/login',{proof:'a'.repeat(64)});assert.equal(login.status,200);assert((await login.json()).session);
  assert.equal((await request('/snapshot')).status,401);
  assert.equal((await request('/published',null,null,'https://evil.test')).status,403);
  for(let i=0;i<3;i++)await request('/login',{proof:'b'.repeat(64)});
  assert.equal((await request('/login',{proof:'a'.repeat(64)})).status,429);
});
test('Supabase keeps drafts private, rejects stale saves and limits export to published assets',async()=>{
  const {request}=mockDatabase(),session=await createSession(env.SESSION_SECRET);
  const encode=x=>btoa(JSON.stringify(x));
  const draft='drafts/example.json',post='posts/example.json',asset='public/uploads/example/12345678-1234-1234-1234-123456789012.txt';
  const encrypted={version:1,iv:btoa('123456789012'),data:btoa('encrypted private draft data')};
  const save=await request('/commit',{changes:[{path:draft,content:encode(encrypted)}],expected:{[draft]:null}},session);assert.equal(save.status,200);
  assert.equal((await request('/commit',{changes:[{path:draft,content:encode(encrypted)}],expected:{[draft]:null}},session)).status,409);
  assert.deepEqual(await (await request('/published')).json(),{posts:[],assets:[]});
  assert.equal((await request('/blob/'+'a'.repeat(40))).status,401);
  assert.equal((await request('/commit',{changes:[{path:'public/editor-login.js',content:btoa('bad')}],expected:{'public/editor-login.js':null}},session)).status,400);
  const published={id:'example',title:'Title',body:`<p><a href="/${asset.slice(7)}">File</a></p>`,url:'/2026/12/03/example/',date:'2026-12-03'};
  assert.equal((await request('/commit',{changes:[{path:post,content:encode(published)},{path:asset,content:btoa('hello')}],expected:{[post]:null,[asset]:null}},session)).status,200);
  const catalog=await (await request('/published')).json();assert.equal(catalog.posts.length,1);assert.equal(catalog.assets.length,1);assert(!JSON.stringify(catalog).includes('encrypted'));
  assert.equal(await (await request('/asset/'+asset.slice(7))).text(),'hello');
  const snapshot=await (await request('/snapshot',null,session)).json(),sha=new Map(snapshot.files).get(post);
  await request('/commit',{changes:[{path:post,content:encode({id:'example',unpublished:true})}],expected:{[post]:sha}},session);
  assert.deepEqual(await (await request('/published')).json(),{posts:[],assets:[]});
  assert.equal((await request('/asset/'+asset.slice(7))).status,404);
});
