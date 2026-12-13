// Real HEIC decoding under the editor's strict CSP, followed by an encrypted
// save/reopen/publish against the in-memory backend. No live writes.
import {chromium, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {deriveKey, toBase64} from '../public/editor-crypto.js';
import {GitHubPosts} from '../editor/github.js';
import {GitHubGallery, GALLERY_PATH, GALLERY_DRAFT} from '../editor/gallery.js';
import {mockWorker} from './mock-worker.mjs';

const root = mkdtempSync(join(tmpdir(), 'aans-heic-'));
await build({entryPoints:['editor/gallery-image.js'],bundle:true,format:'esm',outfile:join(root,'prepare.js')});
await build({entryPoints:['editor/heic.js'],bundle:true,format:'esm',minify:true,outfile:join(root,'editor-heic.js')});
await build({stdin:{contents:"export {mountGalleryEditor} from './editor/gallery.js'; export {GitHubPosts} from './editor/github.js'; export {deriveKey} from './public/editor-crypto.js';",resolveDir:process.cwd()},bundle:true,format:'esm',outfile:join(root,'ui.js')});
const server = createServer((req,res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; worker-src 'self' blob:; img-src 'self' blob:; object-src 'none'");
  if (req.url === '/') {res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Gallery HEIC test</title>');return;}
  res.setHeader('Content-Type','text/javascript');
  try {res.end(readFileSync(join(root,req.url.slice(1))));} catch {res.writeHead(404);res.end();}
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  const page = await browser.newPage();
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const results = await page.evaluate(async bytes => {
    const {prepareGalleryImage,GALLERY_ACCEPT} = await import('/prepare.js');
    const converted=[];
    for (const [name,type] of [['IMG_1234.HEIC',''],['photo.heif','image/heif'],['camera-photo','image/heic']]) {
      const file = await prepareGalleryImage(new File([new Uint8Array(bytes)],name,{type}));
      const bitmap=await createImageBitmap(file);
      converted.push({name:file.name,type:file.type,bytes:[...new Uint8Array(await file.arrayBuffer())],width:bitmap.width,height:bitmap.height});
      bitmap.close();
    }
    let corrupt;
    try {await prepareGalleryImage(new File(['invalid'],'broken.heic'));} catch(error) {corrupt=error.message;}
    // Existing formats continue to work and unsupported files still fail.
    const jpeg=new File([new Uint8Array(converted[0].bytes)],'existing.jpg',{type:'image/jpeg'});
    const existing=await prepareGalleryImage(jpeg);
    let invalid;
    try {await prepareGalleryImage(new File(['invalid'],'photo.svg',{type:'image/svg+xml'}));} catch(error) {invalid=error.message;}
    return {converted,corrupt,invalid,unchanged:existing===jpeg,accept:GALLERY_ACCEPT};
  }, [...readFileSync('tests/fixtures/gallery.heic')]);
  assert.equal(errors.length,0,errors.join('\n'));
  assert(results.accept.includes('.heic') && results.accept.includes('.heif'));
  assert.match(results.corrupt,/could not be converted/);
  assert.match(results.invalid,/Choose/);
  assert(results.unchanged);
  for (const result of results.converted) {
    assert.equal(result.type,'image/jpeg'); assert.match(result.name,/\.jpg$/);
    assert.equal(result.width,64); assert.equal(result.height,48);
    assert.deepEqual(result.bytes.slice(0,2),[255,216]);
  }
  // Exercise the real file picker and editor buttons through upload HTTP requests.
  const uiMock=await mockWorker([]);
  await page.route('**/api/**',async route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname.slice('/api'.length)+new URL(request.url()).search;
    const response=await uiMock.fetcher('https://arts-angels-editor.artsangelsnorthshore.workers.dev'+path,{method:request.method(),headers:request.headers(),...(request.postData()?{body:request.postData()}:{})});
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  });
  await page.evaluate(async session=>{
    const {mountGalleryEditor,GitHubPosts,deriveKey}=await import('/ui.js');
    document.body.innerHTML='<div id="library"><div class="library-heading"></div></div><div id="workspace"></div><p id="message" role="status"></p>';
    window.artsCalendarFeed={subscribe:()=>({refresh(){}})};
    const key=await deriveKey('heic ui test',{name:'PBKDF2',iterations:600000,salt:btoa(String.fromCharCode(...new Uint8Array(32)))});
    const backend=new GitHubPosts({key,seed:[],clean:x=>x,endpoint:location.origin+'/api'});
    await backend.connect(session);
    const message=text=>document.querySelector('#message').textContent=text;
    mountGalleryEditor({backend,base:location.origin+'/',message,task:async callback=>{try{await callback();}catch(error){message(error.message);}},onBack:async()=>{document.querySelector('#gallery-workspace').hidden=true;document.querySelector('#library').hidden=false;}});
  },uiMock.session);
  await page.locator('#manage-gallery').click();
  const chooserPromise=page.waitForEvent('filechooser');
  await page.locator('#gallery-upload').click();
  const chooser=await chooserPromise;
  await chooser.setFiles([
    {name:'phone.HEIC',mimeType:'',buffer:readFileSync('tests/fixtures/gallery.heic')},
    {name:'second.heif',mimeType:'image/heif',buffer:readFileSync('tests/fixtures/gallery.heic')}
  ]);
  await expect(page.locator('.gallery-photo-card')).toHaveCount(2);
  await expect(page.locator('#message')).toContainText('Photos added');
  await expect.poll(()=>page.locator('.gallery-photo-card img').evaluateAll(imgs=>imgs.every(img=>img.complete&&img.naturalWidth===64))).toBe(true);
  await page.locator('#gallery-save').click();
  await expect(page.locator('#gallery-state')).toHaveText('Saved in drafts');
  assert(uiMock.github.files().has(GALLERY_DRAFT));
  assert(!uiMock.github.files().has(GALLERY_PATH));
  await page.locator('#gallery-back').click();
  await page.locator('#manage-gallery').click();
  await expect(page.locator('.gallery-photo-card')).toHaveCount(2);
  await expect.poll(()=>page.locator('.gallery-photo-card img').evaluateAll(imgs=>imgs.every(img=>img.complete&&img.naturalWidth===64))).toBe(true);
  await page.locator('#gallery-preview').click();
  await expect(page.locator('dialog.gallery-draft-preview img')).toHaveCount(2);
  await page.getByRole('button',{name:'Close preview',exact:true}).click();
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#gallery-publish').click();
  await expect(page.locator('#gallery-state')).toHaveText('Publication queued');
  const live=JSON.parse(uiMock.github.blobs.get(uiMock.github.files().get(GALLERY_PATH)));
  assert.equal(live.photos.length,2);
  assert(live.photos.every(photo=>photo.src.endsWith('.jpg')&&uiMock.github.files().has('public'+photo.src)));
  assert.equal(uiMock.github.dispatches,1);
  assert.equal(errors.length,0,errors.join('\n'));
  const key=await deriveKey('heic test',{name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))});
  const mock=await mockWorker([]), original=globalThis.fetch;
  globalThis.fetch=mock.fetcher;
  try {
    const backend=new GitHubPosts({key,seed:[],clean:x=>x}); await backend.connect(mock.session);
    const store=new GitHubGallery(backend); const value=await store.open();
    const result=results.converted[0];
    value.photos.push(store.addFile(new File([new Uint8Array(result.bytes)],result.name,{type:result.type})));
    await store.save(value);
    const reopened=new GitHubGallery(backend); const draft=await reopened.open();
    assert.equal(draft.photos[0].upload.type,'image/jpeg');
    assert.deepEqual(new Uint8Array(await (await reopened.file(draft.photos[0])).arrayBuffer()),new Uint8Array(result.bytes));
    const published=await reopened.publish();
    assert.match(published.photos[0].src,/\.jpg$/);
    assert(mock.github.files().has('public'+published.photos[0].src));
  } finally {globalThis.fetch=original;}
  console.log('HEIC/HEIF conversion, strict CSP, JPEG regression, corrupt input and encrypted save/reopen/publish passed.');
} finally {
  await browser.close(); await new Promise(resolve=>server.close(resolve));
  rmSync(root,{recursive:true,force:true});
}
