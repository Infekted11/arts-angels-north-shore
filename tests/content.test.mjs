import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {attachmentType,attachmentLink,hydrateAttachments,serializeAttachments,normalizeLinkURL} from '../editor/content.js';
const body=html=>parseHTML('<!doctype html><html><body>'+html+'</body></html>').document.body;
test('attachment types use filename fallback for missing or generic MIME and reject unsupported, empty and oversized files',()=>{
  const file={name:'Meeting Slides.PDF',type:'',size:100};
  for(const type of ['', 'application/octet-stream','application/x-pdf','application/pdf'])assert.equal(attachmentType({...file,type}),'application/pdf');
  assert.equal(attachmentType({...file,name:'notes.docx',type:'application/octet-stream'}),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(attachmentType({...file,name:'notes.txt',type:'text/plain; charset=utf-8'}),'text/plain');
  assert.equal(attachmentType({...file,size:20*1024*1024}),'application/pdf');
  for(const input of [{...file,name:'file.exe'},{...file,type:'text/html'},{...file,size:0},{...file,size:20*1024*1024+1}])assert.throws(()=>attachmentType(input));
});
test('attachments have a file icon, filename and named remove button; only a clean link is saved',()=>{
  const root=body('<p>Before </p>'),url='data:application/pdf;base64,JVBERg==',name='Concert & rehearsal.pdf';
  root.append(attachmentLink(root.ownerDocument,url,name));hydrateAttachments(root);
  assert.equal(root.querySelectorAll('.editor-attachment').length,1);
  assert.equal(root.querySelector('.attachment-name').textContent,name);
  assert.equal(root.querySelector('button').getAttribute('aria-label'),'Remove '+name);
  assert.equal(root.querySelectorAll('svg').length,2);
  assert.equal(root.querySelector('.editor-attachment').getAttribute('contenteditable'),'false');
  hydrateAttachments(root);assert.equal(root.querySelectorAll('.editor-attachment').length,1);
  serializeAttachments(root);
  assert.equal(root.querySelector('a').getAttribute('href'),url);
  assert.equal(root.querySelector('a').textContent,name);
  assert.equal(root.querySelector('a').className,'post-attachment');
  assert.equal(root.querySelector('button,svg,[contenteditable],.editor-attachment'),null);
  hydrateAttachments(root);assert(root.querySelector('button'));
});
test('previous image uploads become attachment rows; ordinary links stay editable',()=>{
  const root=body('<img src="/uploads/post/photo.png" alt="photo.png"><a href="/uploads/post/slides.pdf">slides.pdf</a><a href="https://example.com">Website</a><img src="/assets/hero.jpg">');
  hydrateAttachments(root);assert.equal(root.querySelectorAll('.editor-attachment').length,2);
  assert.equal(root.querySelectorAll('img').length,1);
  assert.equal(root.querySelector('a[href="https://example.com"]').textContent,'Website');
});
test('links normalize domains and email addresses, support internal paths, and reject unsafe URLs',()=>{
  assert.equal(normalizeLinkURL('example.com'),'https://example.com/');
  assert.equal(normalizeLinkURL('hello@example.com'),'mailto:hello@example.com');
  for(const url of ['/calendar/','#meeting','tel:+15551234567','https://example.com/page'])assert.equal(normalizeLinkURL(url),url);
  for(const url of ['javascript:alert(1)','data:text/html,test','//evil.test','/\\evil.test','https://user:password@example.com','https://example.\ncom'])assert.throws(()=>normalizeLinkURL(url));
});
