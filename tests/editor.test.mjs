import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deriveKey,encrypt,decrypt,toBase64} from '../public/editor-crypto.js';
import {GitHubPosts} from '../editor/github.js';
import {mockWorker} from './mock-worker.mjs';
const kdf={name:'PBKDF2',iterations:600000,salt:toBase64(crypto.getRandomValues(new Uint8Array(32)))};
const seed=JSON.parse(readFileSync('_site/editor/posts.json','utf8'));
test('authenticated encryption rejects wrong keys, modified content and swapped draft IDs',async()=>{
  const key=await deriveKey('test password',kdf),wrong=await deriveKey('wrong password',kdf);
  const post={title:'Private post',body:'Private body'};
  const envelope=await encrypt(post,key,'aans:draft:one');
  assert(!JSON.stringify(envelope).includes('Private'));
  assert.deepEqual(await decrypt(envelope,key,'aans:draft:one'),post);
  await assert.rejects(decrypt(envelope,wrong,'aans:draft:one'));
  await assert.rejects(decrypt(envelope,key,'aans:draft:two'));
  await assert.rejects(decrypt({...envelope,data:'AAAA'+envelope.data.slice(4)},key,'aans:draft:one'));
});
test('GitHub draft saves are encrypted; original stays published; stale saves fail; unpublish and delete preserve correct state',async()=>{
  const key=await deriveKey('test password',kdf),server=await mockWorker(seed),mock=server.github,originalFetch=globalThis.fetch;
  globalThis.fetch=server.fetcher;
  try{
    const posts=new GitHubPosts({key,seed,clean:html=>html});
    await assert.rejects(posts.save({title:'Private title',body:'Body'}),/Sign in again/);
    await posts.connect(server.session);
    const original=seed[0];
    const saved=await posts.save({id:original.id,title:'Private title',body:'Secret body'});
    assert.equal(posts.live.get(original.id).title,original.title);
    const encrypted=mock.blobs.get(mock.files().get(`drafts/${original.id}.json`));
    assert(!encrypted.includes('Private title'));assert(!encrypted.includes('Secret body'));
    assert(!mock.files().has(`posts/${original.id}.json`));
    await assert.rejects(posts.save({id:original.id,title:'Stale',body:'body',revision:null}),/changed/);
    const second=new GitHubPosts({key,seed,clean:html=>html});await second.connect(server.session);
    assert.equal(second.open(original.id).post.title,'Private title');assert.equal(second.open(original.id).revision,saved.revision);
    await posts.mutate('unpublish',original.id);
    assert(!posts.live.has(original.id));assert(posts.drafts.has(original.id));
    assert(JSON.parse(mock.blobs.get(mock.files().get(`posts/${original.id}.json`))).unpublished);
    await posts.mutate('delete',original.id);
    assert(!mock.files().has(`posts/${original.source}`));assert(!mock.files().has(`drafts/${original.id}.json`));assert(!posts.list().some(p=>p.id===original.id));
  }finally{globalThis.fetch=originalFetch;}
});
