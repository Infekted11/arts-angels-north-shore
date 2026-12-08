import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {parseHTML} from 'linkedom';
import {normalize} from '../calendar-worker/index.js';
import {galleryEventKey} from '../public/gallery-model.js';
const source=await readFile(new URL('../public/event-details.js',import.meta.url),'utf8');
function sharing(src) {
  const {document}=parseHTML('<html></html>');
  document.currentScript={src};const window={};
  vm.runInNewContext(source,{document,window,URL});
  return window.artsEventDetails;
}
const feed=moved=>`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:concert@google.com\r\nDTSTART:20261208T190000Z\r\nDTEND:20261208T200000Z\r\nRRULE:FREQ=DAILY;COUNT=2\r\nSUMMARY:Concert\r\nEND:VEVENT\r\n${moved?'BEGIN:VEVENT\r\nUID:concert@google.com\r\nRECURRENCE-ID:20261209T190000Z\r\nDTSTART:20261210T190000Z\r\nDTEND:20261210T200000Z\r\nSUMMARY:Concert\r\nEND:VEVENT\r\n':''}END:VCALENDAR`;
test('share links use public occurrence IDs and survive moved recurring occurrences',()=>{
  const api=sharing('http://localhost:4173/arts-angels-north-shore/event-details.js?v=1');
  const original=normalize(feed(false),new Date('2026-12-08T12:00:00Z')).events;
  const moved=normalize(feed(true),new Date('2026-12-08T12:00:00Z')).events;
  assert.notEqual(api.shareURL(original[0]),api.shareURL(original[1]));
  assert.notEqual(original[1].id,moved[1].id);
  assert.equal(api.shareURL(original[1]),api.shareURL(moved[1]));
  assert.equal(galleryEventKey(original[1]),galleryEventKey(moved[1]));
  assert.equal(galleryEventKey(original[1]),api.eventKey(original[1]));
  const url=new URL(api.shareURL(original[0]));
  assert.equal(url.origin,'http://localhost:4173');
  assert.equal(url.pathname,'/arts-angels-north-shore/calendar/');
  assert.equal(url.searchParams.get('event'),new URL(original[0].url).searchParams.get('eid'));
});
test('production uses the Arts Angels domain; malformed IDs do not produce share URLs',()=>{
  const api=sharing('https://infekted11.github.io/arts-angels-north-shore/event-details.js');
  assert.equal(api.shareURL({url:'https://calendar.google.com/calendar/event?eid=event_1'}),'https://artsangelsns.org/calendar/?event=event_1');
  for(const url of [undefined,'https://calendar.google.com.evil.test/calendar/event?eid=x','javascript:alert(1)','https://calendar.google.com/calendar/event?eid=','https://calendar.google.com/calendar/event?eid=%3Cscript%3E'])assert.equal(api.shareURL({url}),null);
});
