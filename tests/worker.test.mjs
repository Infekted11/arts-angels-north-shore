import test from 'node:test';
import assert from 'node:assert/strict';
import {mockWorker} from './mock-worker.mjs';
import {createSession,verifySession,validateChanges} from '../worker/index.js';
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
