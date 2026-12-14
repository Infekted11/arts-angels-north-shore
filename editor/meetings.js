import {encrypt, decrypt, toBase64} from '../public/editor-crypto.js';
import {isMeetingEvent, validateMeeting, validateMeetings} from '../public/meetings-model.js';
export const MEETINGS_PATH = 'public/meetings.json', MEETINGS_DRAFT = 'meetings/draft.json';
const context = 'aans:meetings:v1';
const encode = value => toBase64(new TextEncoder().encode(JSON.stringify(value)));
const types = {pdf:'application/pdf',ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'};
export async function meetingSlides(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (!types[ext] || !file.size || file.size > 20*1024*1024 || file.name.length > 250) throw new Error('Choose a PDF, PPT or PPTX file of up to 20 MB.');
  return {name:file.name, url:`data:${types[ext]};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`};
}
export class GitHubMeetings {
  constructor(backend) { this.backend = backend; }
  async load() {
    const snapshot = await this.backend.snapshot();
    this.expected = Object.fromEntries([MEETINGS_PATH,MEETINGS_DRAFT].map(path=>[path,snapshot.files.get(path)||null]));
    this.live = this.expected[MEETINGS_PATH] ? validateMeetings(await this.backend.readBlob(this.expected[MEETINGS_PATH])) : {version:1,meetings:[]};
    this.value = this.expected[MEETINGS_DRAFT] ? validateMeetings(await decrypt(await this.backend.readBlob(this.expected[MEETINGS_DRAFT]),this.backend.key,context),true) : structuredClone(this.live);
    return this.value;
  }
  async write(value, live, message) {
    validateMeetings(value,true);
    const encrypted = JSON.stringify(await encrypt(value,this.backend.key,context));
    const staged = await this.backend.stagePostBlob(MEETINGS_DRAFT,encrypted);
    const changes = [staged];
    if (live) changes.push({path:MEETINGS_PATH,content:encode(validateMeetings(live))});
    const result = await this.backend.commit(message,changes,{...this.expected});
    for (const [path,sha] of result.files) if (path in this.expected) this.expected[path]=sha;
    this.value=value;
    if (live) this.live=live;
  }
  async save(meeting) {
    validateMeeting(meeting,true);
    const value = {...this.value,meetings:[...this.value.meetings.filter(m=>m.id!==meeting.id),structuredClone(meeting)]};
    await this.write(value,null,'Save encrypted meeting draft');
  }
  async publish(id) {
    const meeting = structuredClone(this.value.meetings.find(m=>m.id===id));
    validateMeeting(meeting,true);
    let upload;
    if (meeting.slides?.url.startsWith('data:')) {
      const ext=meeting.slides.name.split('.').pop().toLowerCase();
      const path=`public/uploads/meetings/${crypto.randomUUID()}.${ext}`;
      upload=await this.backend.stagePostBlob(path,meeting.slides.url.split(',')[1]);
      meeting.slides.url='/'+path.slice(7);
    }
    const value={...this.value,meetings:this.value.meetings.map(m=>m.id===id?meeting:m)};
    const live={version:1,meetings:[...this.live.meetings.filter(m=>m.id!==id),meeting]};
    // Include the slides and both catalogs in one optimistic commit.
    const encrypted=JSON.stringify(await encrypt(value,this.backend.key,context));
    const staged=await this.backend.stagePostBlob(MEETINGS_DRAFT,encrypted);
    const result=await this.backend.commit('Publish meeting',[...(upload?[upload]:[]),staged,{path:MEETINGS_PATH,content:encode(validateMeetings(live))}],{...this.expected});
    for(const [path,sha] of result.files)if(path in this.expected)this.expected[path]=sha;
    this.value=value;this.live=live;
    return meeting;
  }
  async remove(id, permanent=false) {
    const value=permanent?{...this.value,meetings:this.value.meetings.filter(m=>m.id!==id)}:this.value;
    const live={...this.live,meetings:this.live.meetings.filter(m=>m.id!==id)};
    await this.write(value,live,permanent?'Delete meeting':'Unpublish meeting');
  }
}

export function mountMeetingsEditor({backend,base,task,message}) {
  const store=new GitHubMeetings(backend), section=document.createElement('section');
  section.id='meetings-workspace';section.hidden=true;
  section.innerHTML=`<div id="meetings-library"><div class="library-heading"><h1>Meetings</h1><p id="meetings-count"></p></div><div id="meetings-grid" class="post-grid"></div></div>
  <div id="meeting-workspace" hidden><div class="workspace-heading"><button id="meeting-back" type="button">← All meetings</button><span id="meeting-state"></span></div>
  <form id="meeting-form"><label for="meeting-title">Title</label><input id="meeting-title" maxlength="250" required>
  <label for="meeting-summary">Description (optional)</label><textarea id="meeting-summary" maxlength="5000" rows="4"></textarea>
  <label for="meeting-event-search">Linked event · [Meeting] tag required</label><input id="meeting-event-search" type="search" placeholder="Search meeting events by title or date"><p id="meeting-calendar-status" class="draft-note" role="status"></p><div id="meeting-event-results"></div><p id="meeting-selected-event"></p>
  <label for="meeting-slides-file">Meeting slides</label><input type="file" id="meeting-slides-file" accept=".pdf,.ppt,.pptx"><p class="draft-note">PDF or PowerPoint, up to 20 MB.</p><div id="meeting-slides-current"></div>
  <div class="post-actions"><button id="meeting-save" type="submit">Save draft</button><button id="meeting-publish" type="button" class="primary">Publish meeting</button><button id="meeting-unpublish" type="button">Unpublish</button><button id="meeting-delete" type="button" class="danger">Delete</button></div><p class="draft-note">Drafts stay private until published. Published past meetings appear on Events after deployment finishes.</p></form></div>`;
  document.querySelector('#message').before(section);
  const $=s=>section.querySelector(s);
  let current=null, dirty=false, events=[], subscription;
  function edited(){dirty=true;$('#meeting-state').textContent='Unsaved changes';}
  function renderSlides(){
    const holder=$('#meeting-slides-current');holder.replaceChildren();
    if(!current.slides)return;
    const link=document.createElement('a');link.textContent=current.slides.name;link.href=current.slides.url.startsWith('/')?new URL(current.slides.url.slice(1),base).href:current.slides.url;link.target='_blank';link.rel='noopener';
    const remove=document.createElement('button');remove.type='button';remove.textContent='Remove slides';remove.onclick=()=>{current.slides=null;edited();renderSlides();};holder.append(link,remove);
  }
  function renderEvents(){
    const query=$('#meeting-event-search').value.toLowerCase();
    $('#meeting-event-results').replaceChildren();
    for(const event of events.filter(e=>(e.title+' '+e.start).toLowerCase().includes(query))){
      const button=document.createElement('button');button.type='button';button.textContent=event.title+' · '+window.artsCalendarFeed.when(event);button.onclick=()=>{current.event=structuredClone(event);edited();renderSelected();};$('#meeting-event-results').append(button);
    }
    if(!$('#meeting-event-results').children.length)$('#meeting-event-results').textContent='No matching meeting events. Add [Meeting] on its own line in the calendar event description.';
  }
  function renderSelected(){ $('#meeting-selected-event').textContent=current.event?'Linked: '+current.event.title+' · '+(window.artsCalendarFeed?.when(current.event)||current.event.start.slice(0,10)):'Select a meeting event.'; }
  async function loadCalendar(){
    if(subscription){subscription.refresh();return;}
    $('#meeting-calendar-status').textContent='Loading meeting events…';
    if(!window.artsCalendarFeed)await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=new URL('calendar-feed.js',base).href;script.onload=resolve;script.onerror=()=>reject(new Error('Unable to load calendar events.'));document.head.append(script);});
    subscription=window.artsCalendarFeed.subscribe((data,saved)=>{
      events=data.events.filter(isMeetingEvent).sort((a,b)=>b.start.localeCompare(a.start));
      $('#meeting-calendar-status').textContent=saved?'Showing saved calendar events.':'Choose an event with the [Meeting] tag.';
      if(current)renderEvents();
    },(_,hasData)=>{$('#meeting-calendar-status').textContent=hasData?'Live updates are delayed.':'Calendar unavailable. Saved event links are preserved; try reopening Meetings.';});
  }
  function library(){
    current=null;dirty=false;$('#meetings-library').hidden=false;$('#meeting-workspace').hidden=true;
    const grid=$('#meetings-grid');grid.replaceChildren();
    const add=document.createElement('button');add.className='post-card new-post';add.textContent='+ New meeting';add.onclick=()=>task(()=>open());grid.append(add);
    const meetings=[...store.value.meetings].sort((a,b)=>b.event.start.localeCompare(a.event.start));
    $('#meetings-count').textContent=`${meetings.length} meeting${meetings.length===1?'':'s'}`;
    for(const meeting of meetings){
      const button=document.createElement('button');button.className='post-card';
      const live=store.live.meetings.find(m=>m.id===meeting.id),badge=document.createElement('span');badge.className='badge';badge.textContent=live?(JSON.stringify(live)===JSON.stringify(meeting)?'Published':'Published · Draft changes'):'Draft';
      const title=document.createElement('h2');title.textContent=meeting.title;const date=document.createElement('p');date.textContent=meeting.event.start.slice(0,10);button.append(badge,title,date);button.onclick=()=>task(()=>open(meeting));grid.append(button);
    }
  }
  function open(meeting){
    current=structuredClone(meeting||{id:crypto.randomUUID(),title:'',description:'',event:null,slides:null});dirty=false;
    $('#meetings-library').hidden=true;$('#meeting-workspace').hidden=false;$('#meeting-title').value=current.title;$('#meeting-summary').value=current.description;$('#meeting-event-search').value='';$('#meeting-slides-file').value='';
    $('#meeting-state').textContent=store.live.meetings.some(m=>m.id===current.id)?'Published version stays live':'Unpublished draft';$('#meeting-unpublish').hidden=!store.live.meetings.some(m=>m.id===current.id);$('#meeting-delete').hidden=!meeting;
    renderSlides();renderSelected();renderEvents();$('#meeting-title').focus();
  }
  async function save(){
    current.title=$('#meeting-title').value.trim();current.description=$('#meeting-summary').value.trim();
    await store.save(current);dirty=false;$('#meeting-state').textContent='Saved in drafts';$('#meeting-delete').hidden=false;message('Meeting draft saved.');
  }
  $('#meeting-title').oninput=edited;$('#meeting-summary').oninput=edited;$('#meeting-event-search').oninput=renderEvents;
  $('#meeting-slides-file').onchange=()=>task(async()=>{const file=$('#meeting-slides-file').files[0];$('#meeting-slides-file').value='';if(file){current.slides=await meetingSlides(file);edited();renderSlides();message('Slides attached. Save draft or publish to keep them.');}});
  $('#meeting-form').onsubmit=event=>{event.preventDefault();task(save);};
  $('#meeting-back').onclick=()=>task(async()=>{if(dirty)await save();library();});
  $('#meeting-publish').onclick=()=>task(async()=>{if(!confirm('Publish this meeting?'))return;await save();current=await store.publish(current.id);renderSlides();$('#meeting-state').textContent='Publication queued';$('#meeting-unpublish').hidden=false;message('Meeting published. Events will update when deployment finishes.');});
  $('#meeting-unpublish').onclick=()=>task(async()=>{if(!confirm('Unpublish this meeting? A private draft will remain.'))return;if(dirty)await save();await store.remove(current.id);$('#meeting-unpublish').hidden=true;$('#meeting-state').textContent='Unpublished draft';message('Meeting unpublished. Events will update when deployment finishes.');});
  $('#meeting-delete').onclick=()=>task(async()=>{if(!confirm('Delete this meeting and its draft permanently?'))return;await store.remove(current.id,true);library();message('Meeting deleted. Events will update when deployment finishes.');});
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
  return {hide(){section.hidden=true;},async show(){await store.load();library();section.hidden=false;await loadCalendar();},async saveIfDirty(){if(dirty)await save();}};
}
