// Run from the repo root. Builds disposable output and uses an in-memory Worker; never writes live content.
import {chromium, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {resolve,extname} from 'node:path';
import {mockWorker} from './mock-worker.mjs';
import {deriveKey, encrypt, passwordProof, toBase64} from '../public/editor-crypto.js';
import {GALLERY_PATH,GALLERY_DRAFT} from '../editor/gallery.js';

const root=resolve(process.env.GALLERY_REVIEW_ROOT||'/private/tmp/test-aans-gallery-review');
const port=Number(process.env.GALLERY_REVIEW_PORT||4175);
const base=`http://127.0.0.1:${port}/`;
execFileSync('.venv/bin/python',['scripts/build-pages.py','--base-path','','--output',root]);
const source=JSON.parse(readFileSync('public/gallery/photos.json','utf8'));
const events=[['show_matinee','2026-12-09T14:00:00-05:00'],['show_evening','2026-12-09T19:00:00-05:00'],['unlinked','2026-12-10T19:00:00-05:00'],['parent_only','2026-12-11T19:00:00-05:00']].map(([key,start])=>({id:key+'/'+start,title:'Winter Concert',start,end:start.replace(/T\d\d:/,'T21:'),description:'Tickets: https://example.com/tickets\nLivestream: https://example.com/watch',url:'https://calendar.google.com/calendar/event?eid='+key}));
const calendar={events,rangeStart:'2025-01-01',rangeEnd:'2029-01-01',updatedAt:'2026-12-08T17:00:00Z'};
const catalog={version:1,categories:[{id:'flat',name:'Archive'},{id:'parent',name:'Concerts',eventKeys:['show_matinee','parent_only']},{id:'child',name:'Evening photos',parentId:'parent',eventKeys:['show_matinee','show_evening']}],photos:source.photos.map((photo,index)=>({...photo,categoryId:index===0?'parent':index<=2?'child':'flat'}))};
writeFileSync(root+'/gallery/photos.json',JSON.stringify(catalog));
writeFileSync(root+'/calendar-events.json',JSON.stringify(calendar));
execFileSync('.venv/bin/python',['-c',"import sys;sys.path.insert(0,'scripts');from build_gallery import build_gallery;build_gallery(sys.argv[1])",root]);
const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.ttf':'font/ttf','.woff2':'font/woff2','.webp':'image/webp','.svg':'image/svg+xml','.png':'image/png','.jpeg':'image/jpeg','.jpg':'image/jpeg'};
let reviewBackend, reviewLocked;
const reviewMode=process.argv.includes('--review');
const server=createServer(async (req,res)=>{
  try{
    const url=new URL(req.url,base); let path=decodeURIComponent(url.pathname);
    if(reviewMode && path.startsWith('/review-api/')) {
      let body=''; for await(const chunk of req)body+=chunk;
      const response=await reviewBackend.fetcher('https://arts-angels-editor.artsangelsnorthshore.workers.dev'+path.slice('/review-api'.length)+url.search,{method:req.method,headers:req.headers,...(body?{body}:{})});
      res.writeHead(response.status,{...Object.fromEntries(response.headers),'Access-Control-Allow-Origin':new URL(base).origin});res.end(await response.text());return;
    }
    if(reviewMode && path==='/editor/locked.json') {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(reviewLocked));return;}
    if(reviewMode && path==='/editor/posts.json') {res.writeHead(200,{'Content-Type':'application/json'});res.end('[]');return;}

    if(path.endsWith('/'))path+='index.html'; const file=resolve(root,'.'+path);
    if(!file.startsWith(root+'/'))throw Error('Invalid');
    const content=readFileSync(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(content);
  }catch{if(!res.headersSent)res.writeHead(404);res.end('Not found');}
});
await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
const password='local disposable gallery test';
const kdf={name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))};
const key=await deriveKey(password,kdf);
const workspace=readFileSync('editor/workspace.html','utf8');
const locked={...await encrypt(reviewMode ? workspace.replace('<main>','<main><p class="draft-note">Local sample review. Saves stay in the test backend on this computer.</p>') : workspace,key,'aans:editor:v1'),kdf};
if(reviewMode) {
  reviewBackend=await mockWorker([],await passwordProof(password,kdf)); reviewLocked=locked;
  reviewBackend.github.files().set(GALLERY_PATH,reviewBackend.github.blob(JSON.stringify(catalog)));
  for(const file of ['editor-api.js','editor-app.js']) {
    const path=root+'/'+file;
    writeFileSync(path,readFileSync(path,'utf8').replaceAll('https://arts-angels-editor.artsangelsnorthshore.workers.dev',base+'review-api'));
  }
  const feedPath=root+'/calendar-feed.js';
  writeFileSync(feedPath,readFileSync(feedPath,'utf8').replace('https://arts-angels-calendar.artsangelsnorthshore.workers.dev/events',base+'calendar-events.json'));
  console.log('Safe local sample review: '+base+'gallery/#gallery-category-child');
  console.log('Private editor: '+base+'editor/ — password: '+password);
  console.log('Saves and publication affect only the in-memory test backend, never GitHub or Google Calendar.');
  await new Promise(()=>{});
}
const browser=await chromium.launch({channel:'chrome',headless:true});
const report=[];
try{
  for(const width of [1280,390]){
    const context=await browser.newContext({viewport:{width,height:900},permissions:['clipboard-read','clipboard-write']});
    const mock=await mockWorker([],await passwordProof(password,kdf));
    const github=mock.github;
    // Initialize only the in-memory repository; no network writes are possible.
    github.files().set(GALLERY_PATH,github.blob(JSON.stringify(catalog)));
    const errors=[];
    context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
    await context.route('**/calendar-events.json',route=>route.fulfill({json:calendar}));
    await context.route('https://arts-angels-calendar.artsangelsnorthshore.workers.dev/events',route=>route.fulfill({json:calendar}));
    await context.route('**/editor/locked.json',route=>route.fulfill({json:locked}));
    await context.route('**/editor/posts.json',route=>route.fulfill({json:[]}));
    await context.route('https://arts-angels-editor.artsangelsnorthshore.workers.dev/**',async route=>{
      const request=route.request();const response=await mock.fetcher(request.url(),{method:request.method(),headers:request.headers(),...(request.postData()?{body:request.postData()}:{} )});
      await route.fulfill({status:response.status,headers:{...Object.fromEntries(response.headers),'Access-Control-Allow-Origin':new URL(base).origin},body:await response.text()});
    });
    await context.route('https://api.github.com/**',route=>{throw Error('Unexpected live GitHub access: '+route.request().url());});
    const page=await context.newPage();
    await page.goto(base+'gallery/');
    const images=page.locator('.gallery-grid figure:not([hidden]) img');
    await expect(images).toHaveCount(catalog.photos.length);
    await expect(page.locator('.gallery-grid')).toHaveCount(1);
    assert(await images.evaluateAll(images=>images.slice(1).every(image=>image.loading==='lazy')));
    await expect(page.locator('.gallery-choices,.gallery-event-links')).toHaveCount(0);
    await page.getByRole('button',{name:'Search gallery',exact:true}).click();
    const searchDialog=page.locator('dialog.gallery-search');
    const gallerySearch=searchDialog.getByRole('searchbox');await expect(gallerySearch).toBeFocused();
    await gallerySearch.fill('Archive');
    await searchDialog.locator('.gallery-search-result').click();await expect(searchDialog).toBeHidden();
    await expect(images).toHaveCount(catalog.photos.length-3);
    await page.goto(base+'gallery/#gallery-category-child');
    await expect(images).toHaveCount(2);
    await expect(page.locator('.gallery-breadcrumbs')).toHaveText('All photos › Concerts › Evening photos');
    await expect(page.locator('.gallery-event-links')).toHaveCount(0);
    const first=images.first();await first.focus();await page.keyboard.press('Enter');
    const lightbox=page.locator('.image-preview');await expect(lightbox).toBeVisible();
    await expect(lightbox.locator('.image-preview-category')).toHaveText('Concerts > Evening photos');
    await expect(lightbox.locator('.image-preview-events a')).toHaveCount(3);
    const captionBox=await lightbox.locator('.image-preview-details').boundingBox(),lastEventBox=await lightbox.locator('.image-preview-events a').last().boundingBox();
    assert(lastEventBox.y+lastEventBox.height<=captionBox.y+captionBox.height,'linked events fit in the photo caption');
    const captionLinks=await lightbox.locator('.image-preview-events a').allTextContents();
    assert(captionLinks.some(text=>text.includes('02:00 PM'))&&captionLinks.some(text=>text.includes('07:00 PM')));
    await page.screenshot({path:`/private/tmp/aans-gallery-caption-${width}.png`});
    await expect.poll(()=>lightbox.locator('img').evaluate(image=>image.complete&&image.naturalWidth>0)).toBe(true);
    await page.keyboard.press('Escape');await expect(first).toBeFocused();
    await page.locator('.gallery-breadcrumbs a').filter({hasText:'Concerts'}).click();
    await expect(images).toHaveCount(3);
    await page.goBack();await expect(images).toHaveCount(2);
    await page.screenshot({path:`/private/tmp/aans-gallery-nested-${width}.png`});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole('button',{name:'Search gallery',exact:true}).click();
    await gallerySearch.fill('not a category');await expect(searchDialog.getByRole('status')).toHaveText('No matching categories or events.');
    await gallerySearch.fill('Evening');await expect(searchDialog.locator('.gallery-search-result')).toHaveCount(1);
    await gallerySearch.fill('Winter Concert');await expect(searchDialog.locator('.gallery-search-result')).toHaveCount(4);
    await page.screenshot({path:`/private/tmp/aans-gallery-search-${width}.png`});
    await searchDialog.locator('.gallery-search-result').filter({hasText:'07:00 PM'}).first().click();
    await expect(page).toHaveURL(base+'gallery/#gallery-category-child');await expect(images).toHaveCount(2);
    await page.getByRole('button',{name:'Search gallery',exact:true}).click();await page.keyboard.press('Escape');await expect(searchDialog).toBeHidden();await expect(page.getByRole('button',{name:'Search gallery',exact:true})).toBeFocused();
    // Actual calendar deep links open the shared popup for the exact occurrence.
    for(const [eventKey,names] of [['show_matinee',['View photos: Concerts','View photos: Concerts > Evening photos']],['show_evening',['View photos']],['parent_only',['View photos']],['unlinked',[]]]){
      await page.goto(base+'calendar/?event='+eventKey);
      const dialog=page.locator('dialog.event-details');await expect(dialog).toBeVisible();
      await expect(dialog.locator('.event-gallery-link')).toHaveCount(names.length);
      if(!names.length)await expect(dialog.locator('.event-gallery-actions')).toBeHidden();
      for(const name of names)await expect(dialog.getByRole('link',{name,exact:true})).toBeVisible();
      await expect(dialog.getByRole('link',{name:/Tickets/})).toHaveAttribute('href','https://example.com/tickets');
      await expect(dialog.getByRole('link',{name:/Livestream/})).toHaveAttribute('href','https://example.com/watch');
      await expect(dialog.getByRole('button',{name:'Copy event link'})).toBeVisible();
      if(eventKey==='show_matinee') {
        await dialog.getByRole('link',{name:names[1],exact:true}).click();
        await expect(page).toHaveURL(base+'gallery/#gallery-category-child');await expect(images).toHaveCount(2);
        await images.first().click();await page.locator('.image-preview-events a').first().click();
        await expect(page.locator('dialog.event-details')).toBeVisible();
      }
      if(eventKey==='show_evening') {
        await expect(dialog.locator('.event-gallery-link')).toHaveAttribute('href',base+'gallery/#gallery-category-child');
        await page.screenshot({path:`/private/tmp/aans-event-photos-${width}.png`});
      }
      if(eventKey==='parent_only')await expect(dialog.locator('.event-gallery-link')).toHaveAttribute('href',base+'gallery/#gallery-category-parent');
    }
    // Unlock the actual private editor against a disposable in-memory Worker.
    await page.goto(base+'editor/');
    await page.locator('#password').fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await page.locator('#manage-gallery').click();
    await expect(page.locator('#gallery-state')).toHaveText('Changes stay private until published');
    await expect(page.getByRole('tabpanel',{name:'Photos',exact:true})).toBeVisible();
    await expect(page.locator('#gallery-category-panel')).toBeHidden();
    await page.getByRole('tab',{name:'Categories',exact:true}).click();
    await expect(page.getByRole('tabpanel',{name:'Categories',exact:true})).toBeVisible();
    await expect(page.locator('#gallery-photo-panel')).toBeHidden();
    await expect(page.locator('#gallery-category-panel [role="status"]')).toContainText('Search by');
    await page.locator('#gallery-category-name').fill('Backstage');
    await page.locator('#gallery-category-parent').selectOption('parent');
    await page.locator('#gallery-category-add').click();
    let row=page.locator('.gallery-category-row').filter({has:page.getByRole('textbox',{name:'Rename Concerts > Backstage',exact:true})});
    await row.getByRole('textbox',{name:'Rename Concerts > Backstage',exact:true}).fill('Rehearsal');
    await row.getByRole('textbox',{name:'Rename Concerts > Backstage',exact:true}).press('Tab');
    const search=row.getByRole('searchbox');
    await search.fill('Winter Concert');
    await expect(row.locator('.gallery-event-results button')).toHaveCount(4);
    const options=await row.locator('.gallery-event-results button').allTextContents();
    assert(options.some(text=>text.includes('2:00 PM')) && options.some(text=>text.includes('7:00 PM')));
    await row.locator('.gallery-event-results button').filter({hasText:'December 9, 2026 · 7:00 PM'}).click();
    await search.fill('2026-12-10');await row.locator('.gallery-event-results button').click();
    await expect(row.locator('ul button')).toHaveCount(2);
    await row.locator('ul button').first().click();await expect(row.locator('ul button')).toHaveCount(1);
    // Link an event to a whole parent category using the same picker.
    const parent=page.locator('.gallery-category-row[data-category-id="flat"]');
    await parent.getByRole('searchbox').fill('2026-12-10');await parent.locator('.gallery-event-results button').click();
    await expect(parent.locator('ul button')).toHaveCount(1);
    await page.getByRole('tab',{name:'Categories',exact:true}).focus();await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab',{name:'Photos',exact:true})).toBeFocused();
    const assignment=page.locator('.gallery-photo-card select').first();
    const newId=await assignment.locator('option').filter({hasText:'Concerts > Rehearsal'}).getAttribute('value');
    await assignment.selectOption(newId);
    await page.locator('#gallery-preview').click();
    const preview=page.locator('dialog.gallery-draft-preview');await expect(preview).toBeVisible();
    await preview.getByRole('combobox',{name:'Preview category'}).selectOption(newId);
    await expect(preview.locator('figure')).toHaveCount(1);await preview.getByRole('button',{name:'Close preview'}).click();
    await page.locator('#gallery-save').click();await expect(page.locator('#gallery-state')).toHaveText('Saved in drafts');
    assert(github.files().has(GALLERY_DRAFT));assert.equal(github.dispatches||0,0);
    const liveBefore=JSON.parse(github.blobs.get(github.files().get(GALLERY_PATH)));
    assert(!liveBefore.categories.some(category=>category.name==='Rehearsal'));
    await page.reload();await page.locator('#password').fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.locator('#manage-gallery').click();
    await expect(page.locator('.gallery-photo-card select').first()).toHaveValue(newId);
    await page.getByRole('tab',{name:'Categories',exact:true}).click();
    row=page.locator(`.gallery-category-row[data-category-id="${newId}"]`);
    await expect(row.locator('ul')).toContainText('December 10, 2026');
    await page.screenshot({path:`/private/tmp/aans-gallery-editor-categories-${width}.png`});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    // Draft-only association must not appear on the public event.
    const publicPage=await context.newPage();await publicPage.goto(base+'calendar/?event=unlinked');
    await expect(publicPage.locator('dialog.event-details')).toBeVisible();await expect(publicPage.locator('.event-gallery-link')).toHaveCount(0);await publicPage.close();
    // Exercise Publish only against the in-memory backend; never publish actual content.
    page.on('dialog',dialog=>dialog.accept());await page.locator('#gallery-publish').click();
    await expect(page.locator('#gallery-state')).toHaveText('Publication queued');
    const published=JSON.parse(github.blobs.get(github.files().get(GALLERY_PATH)));
    assert.deepEqual(published.categories.find(category=>category.id===newId).eventKeys,['unlinked']);
    assert.equal(published.photos[0].categoryId,newId);assert.equal(github.dispatches,1);
    // Rapid switching while the gallery index fetch is pending must not leak actions between occurrences.
    const race=await context.newPage();let release;
    await race.route('**/gallery/links.json',async route=>{await new Promise(resolve=>release=resolve);await route.continue();});
    await race.goto(base+'calendar/?event=show_matinee');await expect(race.locator('dialog.event-details')).toBeVisible();
    await expect.poll(()=>Boolean(release)).toBe(true);
    await race.evaluate(event=>window.artsEventDetails.open(event,null),events[2]);release();
    await race.waitForTimeout(100);await expect(race.locator('.event-gallery-link')).toHaveCount(0);await race.close();
    assert.deepEqual(errors,[]);report.push({width,passed:'hierarchy, deep links, same-title occurrences, parent/child actions, draft privacy, tabs, preview, encrypted save/reopen and mock publish'});
    await context.close();
  }
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
console.log(JSON.stringify(report,null,2));
