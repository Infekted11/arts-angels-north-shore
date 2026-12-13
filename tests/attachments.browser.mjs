// Uses only an in-memory publishing backend and a disposable editor password.
import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve,extname} from 'node:path';
import {build} from 'esbuild';
import {mockWorker} from './mock-worker.mjs';
import {deriveKey,encrypt,passwordProof,toBase64} from '../public/editor-crypto.js';

const bundle=(await build({entryPoints:['editor/app.js'],bundle:true,format:'esm',write:false})).outputFiles[0].text;
const password='disposable attachment test',kdf={name:'PBKDF2',iterations:600000,salt:toBase64(new Uint8Array(32))};
const locked={...await encrypt(readFileSync('editor/workspace.html','utf8'),await deriveKey(password,kdf),'aans:editor:v1'),kdf};
const mock=await mockWorker([],await passwordProof(password,kdf));
const server=createServer((req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname.replace(/^\/arts-angels-north-shore/,'');
    const file=resolve('public','.'+(path.endsWith('/')?path+'index.html':path));
    assert(file.startsWith(resolve('public')+'/'));
    let body=path==='/editor-app.js'?bundle:readFileSync(file);
    if(extname(file)==='.html')body=body.toString().replace(/((?:src|href)=["'])\/(?!\/)/g,'$1/arts-angels-north-shore/');
    res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css'})[extname(file)]||'application/octet-stream'});res.end(body);
  }catch{res.writeHead(404);res.end('Not found');}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const base=`http://127.0.0.1:${server.address().port}/arts-angels-north-shore/`;
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage();
  await page.route('**/editor/locked.json',route=>route.fulfill({json:locked}));
  await page.route('**/editor/posts.json',route=>route.fulfill({json:[]}));
  await page.route('https://arts-angels-editor.artsangelsnorthshore.workers.dev/**',async route=>{
    const req=route.request(),response=await mock.fetcher(req.url(),{method:req.method(),headers:req.headers(),...(req.postData()?{body:req.postData()}:{})});
    await route.fulfill({status:response.status,headers:{...Object.fromEntries(response.headers),'Access-Control-Allow-Origin':new URL(base).origin},body:await response.text()});
  });
  await page.goto(base+'editor/');await page.locator('#password').fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.locator('.new-post').click();await page.locator('#title').fill('Attachment test');await page.locator('#contents').fill('Post with files');
  const largePDF='%PDF-1.4\n'+'A'.repeat(20*1024*1024-9);
  for(const [name,mimeType,content] of [['slides.pdf','application/pdf',largePDF],['notes.txt','text/plain','PRIVATE FILE'],['notes.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document','PK sample']]){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#insert-file').click()]);
    await chooser.setFiles({name,mimeType,buffer:Buffer.from(content)});
    await expect(page.locator('#attachments .attachment-name').filter({hasText:name})).toHaveCount(1);
    await expect(page.locator('#file-status')).toHaveText(`Attached ${name}. Save draft or Publish to keep it.`);
  }
  // Some browsers/operating systems provide no MIME type for a valid local file.
  await page.locator('#file').evaluate(input=>{
    const files=new DataTransfer();files.items.add(new File(['%PDF-1.4 no MIME'],'Meeting Slides.PDF',{type:''}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await expect(page.locator('#attachments .attachment-name').filter({hasText:'Meeting Slides.PDF'})).toHaveCount(1);
  await page.locator('#save').click();await expect(page.locator('#message')).toHaveText('Draft saved.',{timeout:30000});
  assert(![...mock.github.files().keys()].some(path=>path.startsWith('public/uploads/')));
  await page.locator('#back').click();await page.locator('.post-card').filter({hasText:'Attachment test'}).click();
  await expect(page.locator('#attachments .editor-attachment')).toHaveCount(4);
  page.on('dialog',dialog=>dialog.accept());await page.locator('#publish').click();
  await expect(page.locator('#message')).toHaveText('Published to GitHub. The live site will update when deployment finishes.',{timeout:30000});
  const uploads=[...mock.github.files().keys()].filter(path=>path.startsWith('public/uploads/'));
  assert.equal(uploads.length,4);
  const expectedContents=[largePDF,'PRIVATE FILE','PK sample','%PDF-1.4 no MIME'];
  for(const [index,path] of uploads.entries())assert.equal(mock.github.blobs.get(mock.github.files().get(path)).toString(),expectedContents[index]);
  const postPath=[...mock.github.files().keys()].find(path=>path.startsWith('posts/'));
  const post=JSON.parse(mock.github.blobs.get(mock.github.files().get(postPath)));
  assert(!post.body.includes('data:'));for(const path of uploads)assert(post.body.includes('/'+path.slice(7)));
  // A fresh session must reconstruct attachment rows from their public URLs.
  await page.reload();await page.locator('#password').fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.locator('.post-card').filter({hasText:'Attachment test'}).click();
  await expect(page.locator('#attachments .editor-attachment')).toHaveCount(4);
  await expect(page.locator('#attachments a').first()).toHaveAttribute('href',base+uploads[0].slice(7));
  await page.locator('#attachments .remove-attachment').first().click();await page.locator('#save').click();
  await expect(page.locator('#message')).toHaveText('Draft saved.');assert(mock.github.files().has(uploads[0]));
  await page.locator('#publish').click();await expect(page.locator('#message')).toHaveText('Published to GitHub. The live site will update when deployment finishes.');
  assert(!mock.github.files().has(uploads[0]));assert.equal(mock.github.dispatches,2);
  console.log('Passed: file types, encrypted draft privacy, save/reopen, publish, exact attachment bytes and links, fresh sign-in, draft-only removal and republish.');
}finally{await browser.close();await new Promise(done=>server.close(done));}
