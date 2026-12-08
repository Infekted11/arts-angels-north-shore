import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize, createWorker} from '../calendar-worker/index.js';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
const feed = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:weekly@google.com
DTSTART;TZID=America/New_York:20261025T190000
DTEND;TZID=America/New_York:20261025T200000
RRULE:FREQ=WEEKLY;COUNT=3
EXDATE;TZID=America/New_York:20261101T190000
SUMMARY:Members Meeting
DESCRIPTION:<b>Meeting</b>
END:VEVENT
BEGIN:VEVENT
UID:cancelled@google.com
DTSTART:20261201T000000Z
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:day@google.com
DTSTART;VALUE=DATE:20261203
DTEND;VALUE=DATE:20261204
SUMMARY:All day
END:VEVENT
END:VCALENDAR`;
test('normalizes recurrence, DST, exclusions, cancellations, HTML and all-day dates', () => {
  const data = normalize(feed, new Date('2026-12-03T12:00:00Z'));
  assert.equal(data.events.length, 3);
  assert.equal(data.events[0].start, '2026-10-25T19:00:00-04:00');
  assert.equal(data.events[1].start, '2026-11-08T19:00:00-05:00');
  assert.equal(data.events[0].description, 'Meeting');
  assert.equal(data.events[2].description, '');
  assert.equal(data.events[2].end, '2026-12-04');
});
test('worker exposes only fixed public calendar and returns uncached CORS responses', async () => {
  const worker = createWorker(async url => {assert.match(url,/calendar.google.com\/calendar\/ical\//); return new Response(feed);});
  const response = await worker.fetch(new Request('https://example.com/events'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal((await worker.fetch(new Request('https://example.com/other'))).status, 404);
  assert.equal((await createWorker(async()=>new Response('',{status:503})).fetch(new Request('https://example.com/events'))).status,502);
});
const source = await readFile(new URL('../public/calendar-feed.js',import.meta.url),'utf8');
test('polls every 30 seconds, pauses hidden pages, retains last data and recovers', async () => {
  const {document} = parseHTML('<html></html>');
  document.currentScript = {src:'https://example.com/site/calendar-feed.js'};
  let tick, calls = [], fail = false, delivered = [], errors = [];
  const window = {};
  const data = {events:[],rangeStart:'2025-01-01',rangeEnd:'2029-01-01',updatedAt:'2026-12-03T12:00:00Z'};
  vm.runInNewContext(source,{document,window,URL,AbortSignal,Date,setInterval(fn,ms){assert.equal(ms,30000);tick=fn;},clearInterval(){},fetch:async url=>{calls.push(String(url));if(fail)throw Error('offline');return {ok:true,json:async()=>data};}});
  window.artsCalendarFeed.subscribe((data,saved)=>delivered.push(saved),(error,hasData)=>errors.push(hasData));
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(delivered,[false]);
  fail=true;await tick();assert.deepEqual(errors,[true]);assert.equal(delivered.length,1);
  fail=false;await tick();assert.equal(delivered.length,2);
  document.hidden=true;await tick();assert.equal(calls.length,3);
});
test('uses saved snapshot when initial live request fails, then switches back to live', async () => {
  const {document}=parseHTML('<html></html>'); document.currentScript={src:'https://example.com/site/calendar-feed.js'};
  let tick, fail=true, delivered=[];const window={};
  vm.runInNewContext(source,{document,window,URL,AbortSignal,Date,setInterval(fn){tick=fn;},clearInterval(){},fetch:async url=>{
    if(String(url).includes('workers.dev')&&fail)throw Error('offline');
    return {ok:true,json:async()=>({events:[],rangeStart:'2025-01-01',rangeEnd:'2029-01-01',updatedAt:'2026-12-03T12:00:00Z'})};
  }});
  window.artsCalendarFeed.subscribe((data,saved)=>delivered.push(saved));
  await new Promise(r=>setImmediate(r)); assert.deepEqual(delivered,[true]);fail=false;await tick();assert.deepEqual(delivered,[true,false]);
});

test('description tags expose meeting and status metadata, preserve volunteer and hide markers', async () => {
  const {document} = parseHTML('<html></html>');
  document.currentScript = {src:'https://example.com/site/calendar-feed.js'};
  const window = {};
  const events = [
    {title:'Members',description:'[Meeting]\n[Postponed]\nNew date soon.\n[Volunteer]'},
    {title:'Concert',description:'[canceled]\n[Postponed]\nDetails'},
    {title:'Regular',description:'Meeting'},
  ];
  vm.runInNewContext(source,{document,window,URL,AbortSignal,Date,setInterval(){},clearInterval(){},fetch:async()=>({ok:true,json:async()=>({events,rangeStart:'2025-01-01',rangeEnd:'2029-01-01',updatedAt:'2026-12-03T12:00:00Z'})})});
  let data;
  window.artsCalendarFeed.subscribe(value=>{data=value;});
  await new Promise(r=>setImmediate(r));
  assert.equal(data.events[0].title,'[Postponed] Members');
  assert.equal(data.events[0].meeting,true);
  assert.equal(data.events[0].volunteer,true);
  assert.equal(data.events[0].description,'New date soon.');
  assert.equal(data.events[1].title,'[Canceled] Concert');
  assert.equal(data.events[1].status,'Canceled');
  assert.equal(data.events[2].meeting,false);
  assert.equal(data.events[2].title,'Regular');
});
