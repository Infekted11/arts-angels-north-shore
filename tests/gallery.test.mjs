import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveKey,toBase64,decrypt} from '../public/editor-crypto.js';
import {GitHubPosts} from '../editor/github.js';
import {GitHubGallery,GALLERY_PATH,GALLERY_DRAFT,validateGallery,addGalleryCategory,deleteGalleryCategory} from '../editor/gallery.js';
import {validateChanges} from '../worker/index.js';
import {mockWorker} from './mock-worker.mjs';
import {GALLERY_PHOTO_BYTES,GALLERY_BATCH_BYTES,GALLERY_BATCH_COUNT} from '../editor/gallery-limits.js';
import {promoteGalleryUploads,orderedGalleryCategories} from '../public/gallery-model.js';

test('adding photos promotes only the receiving category and survives draft saves and publication',async()=>{
  const key=await deriveKey('gallery ordering test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try {
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);await gallery.open();
    const categories=[{id:'parent',name:'Music'},{id:'child',name:'Concert',parentId:'parent'},{id:'newer',name:'Art'}];
    await gallery.save({version:1,categories,photos:[]});
    const next=await gallery.save({...gallery.value,photos:[{...photo,categoryId:'parent'}]});
    assert.deepEqual(next.categories.map(c=>c.id),['parent','child','newer']);
    assert.deepEqual(orderedGalleryCategories(next.categories).map(c=>c.id),['parent','newer','child']);
    assert.equal(next.categories[1].photoAddedOrder,undefined);
    const reopened=new GitHubGallery(backend);await reopened.open();
    assert.deepEqual((await reopened.save(reopened.value)).categories,next.categories,'saving again does not promote categories');
    const live=await reopened.publish();assert.deepEqual(live.categories,next.categories);
    const child=promoteGalleryUploads({...live,photos:[...live.photos,{...photo,id:'two',categoryId:'child'}]},live);
    assert.deepEqual(orderedGalleryCategories(child.categories).map(c=>c.id),['child','parent','newer']);
  } finally {globalThis.fetch=original;}
});

const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const photo={id:'one',alt:'Private gallery photo',src:image};
test('gallery drafts stay encrypted, survive reopening and publish photos atomically without creating blog posts',async()=>{
  const key=await deriveKey('gallery test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);assert.equal((await gallery.open()).photos.length,0);
    await gallery.save({version:1,photos:[photo]});
    assert.equal(server.github.dispatches||0,0,'private drafts do not trigger deployment');
    assert(!server.github.files().has(GALLERY_PATH));
    const envelope=JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_DRAFT)));
    assert(!JSON.stringify(envelope).includes(photo.alt));assert(!JSON.stringify(envelope).includes('data:image'));
    const savedPhoto=(await decrypt(envelope,key,'aans:gallery:v1')).photos[0];
    assert(savedPhoto.src.startsWith('draft-image:'));assert.equal(savedPhoto.upload.parts.length,1);
    const reopened=new GitHubGallery(backend);assert.deepEqual((await reopened.open()).photos,[savedPhoto]);
    const live=await reopened.publish();assert.match(live.photos[0].src,/^\/uploads\/gallery\/.*\.png$/);
    assert.equal(server.github.dispatches,1,'publishing explicitly starts a Pages deployment');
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
  assert.throws(()=>validateGallery({version:1,photos:Array.from({length:51},(_,i)=>({...photo,id:String(i)}))},true),/batch/);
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
    const saved=await gallery.save({version:1,categories,photos:[{...photo,categoryId:'art'}]});
    categories.splice(0,categories.length,...saved.categories);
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

test('20 MB photos survive encrypted chunk storage, reopen and publication without changing bytes',async()=>{
  const key=await deriveKey('large gallery test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);await gallery.open();
    const bytes=Buffer.alloc(GALLERY_PHOTO_BYTES,27);Buffer.from(image.split(',')[1],'base64').copy(bytes);
    const large=gallery.addFile(new File([bytes],'large.png',{type:'image/png'}));
    await gallery.save({version:1,photos:[large]});
    assert.equal(gallery.value.photos[0].upload.parts.length,7);
    assert([...server.github.files().keys()].filter(p=>p.startsWith('gallery/media/')).length===7);
    assert(![...server.github.files().keys()].some(p=>p.startsWith('public/uploads/')));
    const reopened=new GitHubGallery(backend),draft=await reopened.open();
    assert.deepEqual(Buffer.from(await (await reopened.file(draft.photos[0])).arrayBuffer()),bytes);
    const live=await reopened.publish();
    const actual=server.github.blobs.get(server.github.files().get('public'+live.photos[0].src));
    assert.deepEqual(actual,bytes);
    assert(!live.photos[0].upload);
  }finally{globalThis.fetch=original;}
});

test('gallery allows 200 MB and 50-photo batches, rejects larger inputs, and supports more than 30 staged photos',async()=>{
  const pending=(id,size)=>({id,alt:'Photo',src:'draft-image:'+id,upload:{id,size,type:'image/jpeg',parts:[]}});
  const value={version:1,photos:Array.from({length:10},()=>pending(crypto.randomUUID(),GALLERY_PHOTO_BYTES))};
  assert.equal(value.photos.reduce((sum,p)=>sum+p.upload.size,0),GALLERY_BATCH_BYTES);
  assert.doesNotThrow(()=>validateGallery(value,true));
  assert.throws(()=>validateGallery({...value,photos:[...value.photos,pending(crypto.randomUUID(),1)]},true),/batch/);
  assert.throws(()=>validateGallery({version:1,photos:[pending(crypto.randomUUID(),GALLERY_PHOTO_BYTES+1)]},true),/draft photo/);
  assert.doesNotThrow(()=>validateGallery({version:1,photos:Array.from({length:GALLERY_BATCH_COUNT},()=>pending(crypto.randomUUID(),1))},true));
  const key=await deriveKey('batch test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);await gallery.open();
    const bytes=Buffer.from(image.split(',')[1],'base64');
    const photos=Array.from({length:50},(_,i)=>gallery.addFile(new File([bytes],`photo-${i}.png`,{type:'image/png'})));
    await gallery.save({version:1,photos});assert.equal((await gallery.publish()).photos.length,50);
  }finally{globalThis.fetch=original;}
});

test('staged upload receipts cannot be forged or applied to a different path',async()=>{
  const key=await deriveKey('receipt test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const path=`public/uploads/gallery/${crypto.randomUUID()}.png`;
    const staged=await backend.stageGalleryBlob(path,image.split(',')[1]);
    const head=server.github.head;
    await assert.rejects(backend.commit('Publish gallery',[{...staged,receipt:'fake'}],{}),/receipt/);
    await assert.rejects(backend.commit('Publish gallery',[{...staged,path:`public/uploads/gallery/${crypto.randomUUID()}.png`}],{}),/receipt/);
    await assert.rejects(backend.stageGalleryBlob('public/editor-app.js',image.split(',')[1]),/path/);
    assert.equal(server.github.head,head);
  }finally{globalThis.fetch=original;}
});

test('a rejected deployment does not lose published gallery changes and exposes a retry warning',async()=>{
  const key=await deriveKey('deploy test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  const handle=server.github.handle.bind(server.github);
  server.github.handle=(url,options)=>url.endsWith('/dispatches')?Promise.resolve(Response.json({message:'denied'},{status:403})):handle(url,options);
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);await gallery.open();await gallery.save({version:1,photos:[]});
    await gallery.publish();assert(server.github.files().has(GALLERY_PATH));assert.match(backend.deploymentWarning,/Changes are saved.*403/);
  }finally{globalThis.fetch=original;}
});

test('one-level subcategories and exact-event associations validate on both sides of publication',()=>{
  const categories=[{id:'parent',name:'Music',eventKeys:['matinee_key','evening_key']},{id:'child',parentId:'parent',name:'Winter',eventKeys:['evening_key']},{id:'other',name:'Theater'},{id:'sibling',parentId:'other',name:'Winter'}];
  const value={version:1,categories,photos:[{id:'a',src:'/assets/photo.jpg',alt:'Parent photo',categoryId:'parent'},{id:'b',src:'/assets/photo.jpg',alt:'Child photo',categoryId:'child'}]};
  const check=value=>validateChanges([{path:GALLERY_PATH,content:Buffer.from(JSON.stringify(value)).toString('base64')}],{[GALLERY_PATH]:null});
  assert.doesNotThrow(()=>validateGallery(value));assert.doesNotThrow(()=>check(value));
  assert.throws(()=>deleteGalleryCategory(value,'parent'),/subcategory/);
  for (const bad of [
    [...categories,{id:'grandchild',name:'Too deep',parentId:'child'}],
    [...categories,{id:'orphan',name:'Orphan',parentId:'missing'}],
    [...categories,{id:'cycle',name:'Cycle',parentId:'cycle'}],
    categories.map(c=>c.id==='parent'?{...c,eventKeys:['same','same']}:c),
    categories.map(c=>c.id==='parent'?{...c,eventKeys:['https://evil.example/']}:c),
    categories.map(c=>c.id==='child'?{...c,parentId:null}:c),
  ]) {
    assert.throws(()=>validateGallery({...value,categories:bad}));
    assert.throws(()=>check({...value,categories:bad}));
  }
});

test('subcategory and event edits stay private across draft saves, reopen, publish and unlink',async()=>{
  const key=await deriveKey('nested test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const server=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=server.fetcher;
  try{
    const backend=new GitHubPosts({key,seed:[],clean:x=>x});await backend.connect(server.session);
    const gallery=new GitHubGallery(backend);await gallery.open();
    const categories=[{id:'parent',name:'Concerts',eventKeys:['first_occurrence']},{id:'child',name:'Evening',parentId:'parent',eventKeys:['second_occurrence']}];
    const saved=await gallery.save({version:1,categories,photos:[{...photo,categoryId:'child'}]});
    categories.splice(0,categories.length,...saved.categories);
    assert(!server.github.files().has(GALLERY_PATH));assert.equal(server.github.dispatches||0,0);
    const reopened=new GitHubGallery(backend);assert.deepEqual((await reopened.open()).categories,categories);
    const live=await reopened.publish();assert.deepEqual(live.categories,categories);
    await reopened.save({...live,categories:categories.map(c=>({...c,name:c.name+' renamed',eventKeys:[]}))});
    assert.deepEqual(JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_PATH))).categories,categories);
    await reopened.publish();
    const unlinked=JSON.parse(server.github.blobs.get(server.github.files().get(GALLERY_PATH)));
    assert(unlinked.categories.every(c=>c.eventKeys.length===0));assert.equal(unlinked.categories[1].id,'child');
  }finally{globalThis.fetch=original;}
});
