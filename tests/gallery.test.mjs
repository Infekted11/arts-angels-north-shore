import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveKey,toBase64,decrypt} from '../public/editor-crypto.js';
import {GitHubPosts} from '../editor/github.js';
import {GitHubGallery,GALLERY_PATH,GALLERY_DRAFT,validateGallery,addGalleryCategory,deleteGalleryCategory} from '../editor/gallery.js';
import {validateChanges} from '../worker/index.js';
import {mockWorker} from './mock-worker.mjs';

const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const photo={id:'one',alt:'Private gallery photo',src:image};
test('gallery drafts stay encrypted, survive reopening and publish photos atomically without creating blog posts',async()=>{
  const key=await deriveKey('gallery test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);assert.equal((await gallery.open()).photos.length,0);
    await gallery.save({version:1,photos:[photo]});
    assert(!server.github.files().has(GALLERY_PATH));
    const envelope=JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_DRAFT)));
    assert(!JSON.stringify(envelope).includes(photo.alt));assert(!JSON.stringify(envelope).includes('data:image'));
    assert.deepEqual((await decrypt(envelope,key,'aans:gallery:v1')).photos,[photo]);
    const reopened=new GitHubGallery(backend);assert.deepEqual((await reopened.open()).photos,[photo]);
    const live=await reopened.publish();assert.match(live.photos[0].src,/^\/uploads\/gallery\/.*\.png$/);
    assert(server.github.files().has('public'+live.photos[0].src));
    assert.deepEqual(JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_PATH))),live);
    await backend.refresh();assert.equal(backend.list().length,0);
    await reopened.save({version:1,photos:[]});
    assert.equal(JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_PATH))).photos.length,1,'removals stay private until publish');
    await reopened.publish();assert.equal(JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_PATH))).photos.length,0);
    assert(server.github.files().has('public'+live.photos[0].src),'published source assets are retained');
  }finally{globalThis.fetch=original;}
});
test('stale gallery saves and publications cannot overwrite newer changes',async()=>{
  const key=await deriveKey('gallery test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const first=new GitHubGallery(backend),second=new GitHubGallery(backend);
    await first.open();await second.open();await first.save({version:1,photos:[photo]});
    await assert.rejects(second.save({version:1,photos:[]}),/changed/);
    await second.open();await first.save({version:1,photos:[{...photo,alt:'Newer description'}]});
    await assert.rejects(second.publish(),/changed/);
  }finally{globalThis.fetch=original;}
});
test('gallery rejects invalid files, excess batches, duplicate identities and code paths',()=>{
  assert.throws(()=>validateGallery({version:1,photos:[{...photo,src:'data:application/pdf;base64,SGVsbG8='}]},true),/Choose/);
  assert.throws(()=>validateGallery({version:1,photos:[photo,photo]},true),/unique/);
  assert.throws(()=>validateGallery({version:1,photos:[{...photo,alt:''}]},true),/description/);
  assert.throws(()=>validateGallery({version:1,photos:Array.from({length:21},(_,i)=>({...photo,id:String(i)}))},true),/batch/);
  const check=value=>validateChanges([{path:GALLERY_PATH,content:Buffer.from(JSON.stringify(value)).toString('base64')}],{[GALLERY_PATH]:null});
  assert.throws(()=>check({version:1,photos:[photo]}),/Invalid gallery photo/);
  assert.throws(()=>check({version:1,photos:[{...photo,src:'/editor-app.js'}]}),/Invalid gallery photo/);
  assert.doesNotThrow(()=>check({version:1,photos:[{...photo,src:'/assets/photo.jpg'}]}));
  assert.throws(()=>validateChanges([{path:GALLERY_DRAFT,content:btoa('{"version":1,"photos":[]}')}],{[GALLERY_DRAFT]:null}),/encrypted/);
});

test('categories retain creation order and only empty categories can be deleted',()=>{
  let value=addGalleryCategory({version:1,photos:[photo]},'Music');
  value=addGalleryCategory(value,'Art');
  assert.deepEqual(value.categories.map(c=>c.name),['Music','Art']);
  const first=value.categories[0].id;
  value.photos=[{...photo,categoryId:first}];
  assert.throws(()=>deleteGalleryCategory(value,first),/every photo/);
  assert.equal(value.categories.length,2);
  assert.throws(()=>validateGallery({...value,categories:value.categories.slice(1)},true),/Move photos/);
  assert.throws(()=>addGalleryCategory(value,' music '),/unique name/);
  value.photos=[{...photo}];
  value=deleteGalleryCategory(value,first);
  assert.deepEqual(value.categories.map(c=>c.name),['Art']);
  value=addGalleryCategory(value,'Theater');
  assert.deepEqual(value.categories.map(c=>c.name),['Art','Theater']);
  assert.deepEqual(validateGallery({version:1,photos:[]}).categories,[],'old galleries remain supported');
});

test('categories and photo assignments survive encrypted saves and publishing; server rejects orphaned photos',async()=>{
  const key=await deriveKey('gallery test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);await gallery.open();
    const categories=[{id:'music',name:'Music'},{id:'art',name:'Art'}];
    await gallery.save({version:1,categories,photos:[{...photo,categoryId:'art'}]});
    const reopened=new GitHubGallery(backend);assert.deepEqual((await reopened.open()).categories,categories);
    await reopened.publish();
    const live=JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_PATH)));
    assert.deepEqual(live.categories,categories);assert.equal(live.photos[0].categoryId,'art');
    await assert.rejects(reopened.save({...live,categories:categories.slice(0,1)}),/Move photos/);
    const bad={...live,categories:categories.slice(0,1)};
    assert.throws(()=>validateChanges([{path:GALLERY_PATH,content:Buffer.from(JSON.stringify(bad)).toString('base64')}],{[GALLERY_PATH]:null}),/Move photos/);
    await reopened.save({...live,categories:[categories[1]]});
    const published=await reopened.publish();assert.deepEqual(published.categories,[categories[1]]);
  }finally{globalThis.fetch=original;}
});
