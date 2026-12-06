import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {parseHTML, DOMParser} from 'linkedom';
const page = await readFile(new URL('../public/volunteer-opportunities/index.html', import.meta.url), 'utf8');
const feed = await readFile(new URL('../public/calendar-feed.js', import.meta.url), 'utf8');
const descriptionSource = await readFile(new URL('../public/event-description.js', import.meta.url), 'utf8');
const source = await readFile(new URL('../public/volunteer.js', import.meta.url), 'utf8');
const event = (title, description, extra = {}) => ({title, description, start:'2026-12-05T14:00:00-05:00', end:'2026-12-05T16:00:00-05:00', location:'High School', url:'https://calendar.google.com/calendar/event?eid=test', ...extra});
async function setup(events) {
  const {document} = parseHTML(page);
  document.currentScript = {src:'https://example.com/site/calendar-feed.js'};
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : ['2026-12-03T17:00:00Z'])); } }
  let tick, fail = false;
  const window = {};
  const context = vm.createContext({document, window, DOMParser, Date:Clock, Intl, URL, AbortSignal, setInterval(fn, ms) {assert.equal(ms,30000); tick=fn;}, clearInterval(){}, fetch:async () => {
    if (fail) throw Error('offline');
    return {ok:true, json:async()=>({events,rangeStart:'2026-01-01',rangeEnd:'2028-01-01',updatedAt:'2026-12-03T17:00:00Z'})};
  }});
  vm.runInContext(feed, context);
  vm.runInContext(descriptionSource, context);
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  return {document, refresh:()=>tick(), offline:()=>{fail=true;}};
}
test('button is in the volunteer section and new page stays out of navigation', async () => {
  const {document} = parseHTML(await readFile(new URL('../public/be-an-angel/index.html', import.meta.url),'utf8'));
  const button = document.querySelector('a[href="/volunteer-opportunities/"]');
  assert(button.classList.contains('wp-block-button__link'));
  assert(document.querySelector('#volunteer').compareDocumentPosition(button) & 4);
  assert.equal(document.querySelector('nav a[href="/volunteer-opportunities/"]'), null);
  assert.equal(parseHTML(page).document.querySelector('nav a[href="/volunteer-opportunities/"]'), null);
});
test('filters trailing markers, removes tag, sorts dates, preserves safe signup links and Eastern times', async () => {
  const {document} = await setup([
    event('Later','Help out.\nhttps://example.com/signup\n[volunteer]  '),
    event('No marker','Help out'),
    event('Not at bottom','[volunteer]\nOther text'),
    event('Past','[volunteer]',{start:'2026-11-01T14:00:00-05:00',end:'2026-11-01T16:00:00-05:00'}),
    event('<b>Today</b>','<img src=x onerror=alert(1)>\n[VOLUNTEER]',{allDay:true,start:'2026-12-03',end:'2026-12-04'}),
    event('Ongoing','[volunteer]',{start:'2026-12-03T11:00:00-05:00',end:'2026-12-03T13:00:00-05:00'})
  ]);
  const list = document.getElementById('volunteer-list');
  assert.deepEqual([...list.querySelectorAll('h2')].map(el=>el.textContent),['<b>Today</b>','Ongoing','Later']);
  assert.doesNotMatch(list.textContent,/\[volunteer\]/i);
  assert.match(list.textContent,/2:00 PM – 4:00 PM Eastern/);
  assert.equal(list.querySelector('img,b'),null);
  assert(list.querySelector('a[href="https://example.com/signup"]'));
});
test('30-second updates add and remove opportunities, retain data on errors and recover', async () => {
  const events = [event('Help','[volunteer]')];
  const state = await setup(events);
  events.push(event('New opportunity','Details\n[volunteer]'));
  await state.refresh();
  assert.equal(state.document.querySelectorAll('.volunteer-opportunity').length,2);
  events.splice(0);
  await state.refresh();
  assert.match(state.document.getElementById('volunteer-list').textContent,/No upcoming/);
  state.offline(); await state.refresh();
  assert.match(state.document.getElementById('volunteer-status').textContent,/updates are delayed/);
  assert.equal(state.document.getElementById('volunteer-retry-wrap').hidden,false);
});
test('shared feed hides the marker for every subscriber, including the calendar', async () => {
  const {document}=parseHTML('<html></html>'); document.currentScript={src:'https://example.com/calendar-feed.js'};
  const window={}; let delivered;
  vm.runInNewContext(feed,{document,window,URL,AbortSignal,Date,setInterval(){},clearInterval(){},fetch:async()=>({ok:true,json:async()=>({events:[event('Help','Details\n[volunteer]\n')],rangeStart:'2026-01-01',rangeEnd:'2028-01-01',updatedAt:'2026-12-03T17:00:00Z'})})});
  window.artsCalendarFeed.subscribe(data=>{delivered=data;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(delivered.events[0].description,'Details');
  assert.equal(delivered.events[0].volunteer,true);
});
