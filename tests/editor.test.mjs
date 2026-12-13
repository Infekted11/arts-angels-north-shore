import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveKey,encrypt,decrypt,toBase64} from '../public/editor-crypto.js';
import {GitHubPosts} from '../editor/github.js';
import {parseHTML} from 'linkedom';
import {mockWorker} from './mock-worker.mjs';
const kdf={name:'PBKDF2',iterations:600000,salt:toBase64(crypto.getRandomValues(new Uint8Array(32)))};
// Exercise both post formats without depending on the live catalog or its order.
const seed=[
  {id:'legacy',source:'legacy.md',title:'Legacy post',body:'<p>Original contents</p>',date:'2026-09-30',url:'/2026/09/30/legacy/',updatedAt:'2026-09-30T00:00:00.000Z'},
  {id:'editor-post',source:'editor-post.json',title:'Editor post',body:'<p>New post contents</p>',date:'2026-12-13',url:'/2026/12/13/editor-post/',updatedAt:'2026-12-13T00:00:00.000Z'}
];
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

test('existing JSON posts survive connecting, publishing another post and reopening the editor',async()=>{
  const key=await deriveKey('test password',kdf),server=await mockWorker(seed),originalFetch=globalThis.fetch,originalParser=globalThis.DOMParser;
  globalThis.fetch=server.fetcher;
  globalThis.DOMParser=class {parseFromString(html){return parseHTML('<html><body>'+html+'</body></html>').document;}};
  try{
    // Put the newest JSON post first, as it appears in the generated catalog.
    const posts=new GitHubPosts({key,seed:[...seed].reverse(),clean:html=>html});await posts.connect(server.session);
    assert.deepEqual(posts.open('editor-post').post,seed[1]);
    const saved=await posts.save({title:'Another post',body:'<p>Another post body</p>'});
    await posts.mutate('publish',saved.draft.id,saved.revision);
    assert.equal(server.github.dispatches,1);
    const reopened=new GitHubPosts({key,seed,clean:html=>html});await reopened.connect(server.session);
    assert.deepEqual(reopened.open('editor-post').post,seed[1]);
    assert.equal(reopened.open(saved.draft.id).post.title,'Another post');
    assert.equal(reopened.open(saved.draft.id).published,true);
  }finally{globalThis.fetch=originalFetch;globalThis.DOMParser=originalParser;}
});

test('multiple large post attachments save and publish without putting file bodies in commit requests',async()=>{
  const key=await deriveKey('test password',kdf),server=await mockWorker(seed),originalFetch=globalThis.fetch,originalParser=globalThis.DOMParser;
  const commits=[];
  globalThis.fetch=(url,options)=>{if(url.endsWith('/commit'))commits.push(options.body.length);return server.fetcher(url,options);};
  globalThis.DOMParser=class {parseFromString(html){return parseHTML('<html><body>'+html+'</body></html>').document;}};
  try{
    const posts=new GitHubPosts({key,seed,clean:html=>html});await posts.connect(server.session);
    const bytes=Math.floor(2.7*1024*1024),file=Buffer.alloc(bytes,65).toString('base64');
    const saved=await posts.save({title:'Large files',body:['first','second','third'].map(name=>`<p><a class="post-attachment" href="data:application/pdf;base64,${file}">${name}.pdf</a></p>`).join('')});
    await posts.mutate('publish',saved.draft.id,saved.revision);
    assert(commits.every(length=>length<10000));
    const uploads=[...server.github.files().keys()].filter(path=>path.startsWith('public/uploads/'));
    assert.equal(uploads.length,3);for(const path of uploads)assert.equal(server.github.blobs.get(server.github.files().get(path)).length,bytes);
  }finally{globalThis.fetch=originalFetch;globalThis.DOMParser=originalParser;}
});
