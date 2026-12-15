import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mockWorker} from './mock-worker.mjs';
const server=await mockWorker([]),mock=server.github;
const browser=await chromium.launch({headless:true,channel:'chrome'}),page=await browser.newPage({viewport:{width:1280,height:1000}});
const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
await page.route('https://arts-angels-editor.artsangelsnorthshore.workers.dev/**',async route=>{
 const request=route.request();const response=await server.fetcher(request.url(),{method:request.method(),headers:request.headers(),...(request.postData()?{body:request.postData()}:{})});await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
});
page.setDefaultTimeout(5000);
await page.goto('http://localhost:4173/editor/');
async function openEditor(){await page.evaluate(async({html,session})=>{
 const doc=new DOMParser().parseFromString(html,'text/html');document.body.replaceChildren(...doc.body.childNodes);
 const key=window.cardsKey??=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 const {startEditor}=await import('/editor-app.js');await startEditor({key,base:new URL('/',location.href),session});
},{html:readFileSync('editor/workspace.html','utf8'),session:server.session});
await page.locator('[data-editor-tab=cards]').click();}
await openEditor();
for(let i=0;i<2;i++){
  await page.click('#add-card');
  const row=page.locator('.card-fields fieldset').last();
  await row.locator('input').first().fill('Highlight '+i);
  await row.locator('textarea').fill('Photo '+i);
  await row.locator('input[type=file]').setInputFiles('public/assets/b7f88a4da27add239b02.jpeg');
  await row.locator('img').waitFor();
}
await page.click('#save-cards');
await page.getByText('Cards draft saved.').waitFor();
await openEditor();
assert.equal(await page.locator('.card-fields input').first().inputValue(),'Highlight 0');
await page.click('#publish-cards');
await page.getByText('Cards published.').waitFor();
const catalog=()=>JSON.parse(mock.blobs.get(mock.files().get('public/cards.json')));
assert.equal(catalog().cards.length,2);
for(let i=0;i<3;i++)await page.click('#add-card');
assert(await page.locator('#add-card').isHidden());
const home=await browser.newPage();
await home.route('**/cards.json',route=>route.fulfill({json:catalog()}));
await home.route('**/uploads/cards/*',route=>route.fulfill({path:'public/assets/b7f88a4da27add239b02.jpeg'}));
await home.goto('http://localhost:4173/arts-angels-north-shore/',{waitUntil:'domcontentloaded'});
await home.locator('.card-controls button[aria-current=true]').waitFor({timeout:5000});
assert.equal(await home.locator('.card-track .header-cover').count(),2);
assert.equal(await home.locator('#home-cards + .wp-block-spacer + .wp-block-columns .arrow-link').count(),1);
assert.equal(await home.locator('.card-track p').first().innerText(),'Photo 0');
await home.setViewportSize({width:390,height:800});
assert(await home.evaluate(()=>document.querySelector('.card-track').offsetWidth<=390));
await home.locator('.card-controls button:nth-child(2)[aria-current=true]').waitFor({timeout:6500});
await home.locator('.card-controls button').first().click();
for(let i=0;i<5;i++)await page.locator('.card-fields button').last().click();
assert.equal(await page.locator('#cards-workspace fieldset').count(),0);
await page.click('#publish-cards');
await page.getByText('Cards published.').waitFor();
assert.equal(catalog().fallback.title,'Supporting the Arts at North Shore');
assert.equal(catalog().cards.length,0);
await home.reload({waitUntil:'domcontentloaded'});
assert.equal(await home.locator('#home-cards h1').innerText(),'Supporting the Arts at North Shore');
assert.deepEqual(errors,[]);
await browser.close();
