import test from 'node:test';
import assert from 'node:assert/strict';
import {GitHubPosts} from '../editor/github.js';
import {GitHubMeetings,meetingSlides,MEETINGS_PATH,MEETINGS_DRAFT} from '../editor/meetings.js';
import {deriveKey,toBase64} from '../public/editor-crypto.js';
import {validateMeetings,pastMeetings,isMeetingEvent} from '../public/meetings-model.js';
import {validateChanges} from '../worker/index.js';
import {mockWorker} from './mock-worker.mjs';
const event={id:'meeting-id',title:'Members meeting',meeting:true,start:'2026-09-29T19:00:00-04:00',end:'2026-09-29T20:00:00-04:00',allDay:false,url:'https://calendar.google.com/calendar/event?eid=meeting'};
const meeting={id:'test-meeting',title:'September meeting',description:'Optional description',event,slides:null};
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64');
async function setup(t){
  const mock=await mockWorker([]),original=globalThis.fetch;globalThis.fetch=mock.fetcher;t.after(()=>globalThis.fetch=original);
  const key=await deriveKey('test-only',{name:'PBKDF2',salt:toBase64(new Uint8Array(32)),iterations:600000});
  const backend=new GitHubPosts({key,seed:[],clean:s=>s});await backend.connect(mock.session);
  const store=new GitHubMeetings(backend);await store.load();return {mock,backend,store};
}
test('meeting drafts encrypt slides, reopen, publish only one record and redeploy; edits stay private',async t=>{
  const {mock,backend,store}=await setup(t);
  const slides=await meetingSlides(new File(['PRIVATE SLIDES'],'September.pptx',{type:'application/octet-stream'}));
  await store.save({...meeting,slides});
  assert(!mock.github.files().has(MEETINGS_PATH));
  assert(!String(mock.github.blobs.get(mock.github.files().get(MEETINGS_DRAFT))).includes('September'));
  assert.equal(mock.github.dispatches,undefined);
  const reopened=new GitHubMeetings(backend);await reopened.load();assert.deepEqual(reopened.value.meetings[0].slides,slides);
  await reopened.save({...meeting,id:'other',title:'Other private meeting'});
  const published=await reopened.publish(meeting.id);assert.match(published.slides.url,/\.pptx$/);
  const live=()=>JSON.parse(mock.github.blobs.get(mock.github.files().get(MEETINGS_PATH)));
  assert.equal(live().meetings.length,1);assert.equal(live().meetings[0].title,meeting.title);assert(!JSON.stringify(live()).includes('data:'));
  const path='public'+published.slides.url;assert.equal(String(mock.github.blobs.get(mock.github.files().get(path))),'PRIVATE SLIDES');
  assert.equal(mock.github.dispatches,1);
  await reopened.save({...published,title:'PRIVATE EDIT'});assert.equal(live().meetings[0].title,meeting.title);
  await reopened.remove(meeting.id);assert.equal(live().meetings.length,0);assert.equal(reopened.value.meetings.length,2);
  await reopened.remove(meeting.id,true);assert.equal(reopened.value.meetings.length,1);assert.equal(mock.github.dispatches,3);
});
test('meeting catalog uses optimistic revisions across editor windows',async t=>{
  const {backend,store}=await setup(t);const stale=new GitHubMeetings(backend);await stale.load();await store.save(meeting);
  await assert.rejects(stale.save({...meeting,title:'Overwrite'}),/changed in another window/);
});
test('meeting publish validates tag and safe slides paths; accepts PDF and PowerPoint uploads',async()=>{
  for(const ext of ['pdf','ppt','pptx'])assert.match((await meetingSlides(new File(['slides'],'slides.'+ext))).url,/^data:application\//);
  await assert.rejects(meetingSlides(new File(['bad'],'slides.html')),/PDF/);
  assert(isMeetingEvent({description:'[Meeting]\nSome text'}));assert(!isMeetingEvent({title:'Meeting',description:'Concert'}));
  assert.throws(()=>validateMeetings({version:1,meetings:[{...meeting,event:{...event,meeting:false}}]}),/tag/);
  assert.throws(()=>validateMeetings({version:1,meetings:[{...meeting,slides:{name:'bad',url:'javascript:alert(1)'}}]}),/slides/);
  assert.throws(()=>validateChanges([{path:MEETINGS_DRAFT,content:encode({version:1,meetings:[meeting]})}],{[MEETINGS_DRAFT]:null}),/encrypted/);
  assert.doesNotThrow(()=>validateChanges([{path:MEETINGS_PATH,content:encode({version:1,meetings:[meeting]})}],{[MEETINGS_PATH]:null}));
});
test('past meetings exclude future and ongoing meetings and sort newest first',()=>{
  const at=start=>({...meeting,id:start,event:{...event,start,end:null}});
  const meetings=[at('2026-09-29T19:00:00-04:00'),at('2027-01-01T19:00:00-05:00'),at('2026-11-30T19:00:00-05:00'),{...meeting,id:'ongoing',event:{...event,start:'2026-12-13T15:00:00-05:00',end:'2026-12-13T18:00:00-05:00'}}];
  assert.deepEqual(pastMeetings(meetings,new Date('2026-12-13T22:00:00Z')).map(m=>m.id),['2026-11-30T19:00:00-05:00','2026-09-29T19:00:00-04:00']);
});

test('20 MB meeting slides round-trip through encrypted staged drafts and atomic publication',async t=>{
  const {mock,backend,store}=await setup(t);
  const bytes=new Uint8Array(20*1024*1024);bytes[0]=37;bytes[bytes.length-1]=91;
  await store.save({...meeting,slides:await meetingSlides(new File([bytes],'large.pptx'))});
  const reopened=new GitHubMeetings(backend);await reopened.load();
  const published=await reopened.publish(meeting.id);
  const uploaded=mock.github.blobs.get(mock.github.files().get('public'+published.slides.url));
  assert.equal(uploaded.length,bytes.length);assert.equal(uploaded[0],37);assert.equal(uploaded[uploaded.length-1],91);
});
