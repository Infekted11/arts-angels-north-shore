import test from 'node:test';
import assert from 'node:assert/strict';
import {mockWorker} from './mock-worker.mjs';
import {createSession,verifySession,validateChanges} from '../worker/index.js';
import {galleryUploadStream} from '../worker/gallery-upload.js';
const endpoint='https://editor.test';
const post=(path,data,session,origin='http://localhost:4173')=>new Request(endpoint+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(session?{Authorization:`Bearer ${session}`}:{})},body:JSON.stringify(data)});
test('server checks sign-in proof, origins, session signatures, expiry and sign-in rate limits',async()=>{
  const {worker,env}=await mockWorker([]);
  assert.equal((await worker.fetch(post('/login',{proof:'b'.repeat(64)}),env)).status,401);
  assert.equal((await worker.fetch(post('/login',{proof:'a'.repeat(64)},null,'https://evil.test'),env)).status,403);
  const response=await worker.fetch(post('/login',{proof:'a'.repeat(64)}),env);
  const body=await response.json();assert(body.session);assert(!JSON.stringify(body).includes('test-token'));
  assert(await verifySession(body.session,env.SESSION_SECRET));assert(!await verifySession(body.session,'wrong secret'));
  assert(!await verifySession(await createSession(env.SESSION_SECRET,1),env.SESSION_SECRET));
  assert.equal((await worker.fetch(post('/commit',{changes:[]}),env)).status,401);
  env.LOGIN_LIMITER.limit=async()=>({success:false});
  assert.equal((await worker.fetch(post('/login',{proof:'a'.repeat(64)}),env)).status,429);
  assert.equal((await worker.fetch(post('/login',{proof:'a'.repeat(64)}),{...env,GITHUB_TOKEN:undefined})).status,503);
});
test('even a signed-in editor cannot alter code, workflows, plaintext drafts or force repository refs',async()=>{
  const {worker,env,session,github}=await mockWorker([]),before=github.head;
  for(const path of ['.github/workflows/pages.yml','public/editor-login.js','editor/workspace.html','public/uploads/post/code.js','posts/example.md']){
    const response=await worker.fetch(post('/commit',{changes:[{path,content:btoa('bad')}],expected:{[path]:null}},session),env);
    assert.equal(response.status,400,path);assert.equal(github.head,before);
  }
  const path='drafts/test.json';
  assert.throws(()=>validateChanges([{path,content:btoa('{"title":"Private plaintext"}')}],{[path]:null}),/encrypted/);
  assert.throws(()=>validateChanges([{path,content:null}],{}),/revision/);
  assert.equal((await worker.fetch(post('/git/refs/heads/main',{force:true},session),env)).status,404);
});

test('encrypted gallery uploads stream intact across arbitrary boundaries, including older editor requests',async()=>{
  const envelope=JSON.stringify({version:1,iv:btoa('i'.repeat(12)),data:btoa('ciphertext'.repeat(30))});
  const encoder=new TextEncoder();
  for(const legacy of [false,true])for(const width of [1,2,3,7,64,1024]){
    const bytes=encoder.encode(legacy?btoa(envelope):envelope);
    const body=new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=width)c.enqueue(bytes.slice(i,i+width));c.close();}});
    const output=JSON.parse(await new Response(galleryUploadStream(body,{privatePart:true,legacy,limit:10000})).text());
    assert.equal(output.encoding,'utf-8');assert.equal(output.content,envelope);
  }
});

test('streaming gallery validation rejects plaintext, malformed envelopes and oversized parts',async()=>{
  const encoder=new TextEncoder();
  for(const text of ['private plaintext',JSON.stringify({version:2,iv:btoa('i'.repeat(12)),data:btoa('ciphertext'.repeat(30))}),JSON.stringify({version:1,iv:btoa('i'.repeat(12)),data:'private plaintext'})]){
    const body=new Blob([text]).stream();
    await assert.rejects(new Response(galleryUploadStream(body,{privatePart:true,limit:10000})).text(),/Invalid/);
  }
  await assert.rejects(new Response(galleryUploadStream(new Blob([encoder.encode('abcde')]).stream(),{privatePart:false,limit:4})).text(),/too large/);
});

test('prepared uploads pass through unchanged with tiny network chunks',async()=>{
  for(const privatePart of [false,true]){
    const content=privatePart?JSON.stringify({version:1,iv:btoa('i'.repeat(12)),data:btoa('ciphertext'.repeat(30))}):btoa('image bytes'.repeat(20));
    const wire=JSON.stringify({encoding:privatePart?'utf-8':'base64',content});
    const bytes=new TextEncoder().encode(wire);
    for(const width of [1,7,65536]){
      const body=new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=width)c.enqueue(bytes.slice(i,i+width));c.close();}});
      assert.equal(await new Response(galleryUploadStream(body,{privatePart,prepared:true,limit:10000})).text(),wire);
    }
  }
  const wire=JSON.stringify({encoding:'utf-8',content:'Private plaintext'.repeat(30)});
  await assert.rejects(new Response(galleryUploadStream(new Blob([wire]).stream(),{privatePart:true,prepared:true,limit:10000})).text(),/Invalid/);
});
