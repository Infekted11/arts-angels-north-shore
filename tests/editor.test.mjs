import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveKey,encrypt,decrypt,toBase64} from '../public/editor-crypto.js';
import {GitHubPosts} from '../editor/github.js';
import {parseHTML} from 'linkedom';
import {mockWorker} from './mock-worker.mjs';
const kdf={name:'PBKDF2',iterations:600000,salt:toBase64(crypto.getRandomValues(new Uint8Array(32)))};
const seed=[{id:'2026-01-01-example',source:'2026-01-01-example.md',title:'Existing article',body:'<p>Existing article.</p>',date:'2026-01-01',url:'/2026/01/01/example/',updatedAt:'2026-01-01T00:00:00.000Z'}];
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

test('publishing keeps attachment presentation and removes unused uploaded files only on publish',async()=>{
  const key=await deriveKey('test password',kdf),server=await mockWorker(seed),mock=server.github,originalFetch=globalThis.fetch,originalParser=globalThis.DOMParser;
  globalThis.fetch=server.fetcher;
  globalThis.DOMParser=class {parseFromString(html){return parseHTML('<html><body>'+html+'</body></html>').document;}};
  try{
    const posts=new GitHubPosts({key,seed,clean:html=>html});await posts.connect(server.session);
    const saved=await posts.save({title:'File test',body:'<p><a class="post-attachment" href="data:text/plain;base64,SGVsbG8=">notes.txt</a></p>'});
    const published=await posts.mutate('publish',saved.draft.id,saved.revision);
    const uploads=[...mock.files().keys()].filter(path=>path.startsWith('public/uploads/'));
    assert.equal(uploads.length,1);
    assert(posts.live.get(saved.draft.id).body.includes('class="post-attachment"'));
    assert(!posts.live.get(saved.draft.id).body.includes('data:'));
    const edited=await posts.save({id:saved.draft.id,revision:published.revision,title:'File test',body:'<p>Attachment removed.</p>'});
    assert(mock.files().has(uploads[0]),'saving a draft must preserve the live attachment');
    await posts.mutate('publish',saved.draft.id,edited.revision);
    assert(!mock.files().has(uploads[0]),'publishing the removal deletes the unused upload');
  }finally{globalThis.fetch=originalFetch;globalThis.DOMParser=originalParser;}
});
