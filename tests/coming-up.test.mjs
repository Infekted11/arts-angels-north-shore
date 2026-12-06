import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {parseHTML, DOMParser} from 'linkedom';

const page = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const feed = await readFile(new URL('../public/calendar-feed.js', import.meta.url), 'utf8');
const source = await readFile(new URL('../public/coming-up.js', import.meta.url), 'utf8');
const descriptionSource = await readFile(new URL('../public/event-description.js', import.meta.url), 'utf8');
const event = (title, start, extra = {}) => ({title, start, description:'', ...extra});
async function setup(events, mode = 'live') {
  const {document} = parseHTML(page);
  document.currentScript = {src:'https://example.com/arts-angels-north-shore/coming-up.js?v=1'};
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : ['2026-12-04T17:00:00Z'])); } }
  let tick;
  let opened;
  const window = {matchMedia:()=>({matches:false,addEventListener(){}}), artsEventDetails:{isOpen:()=>false,open(event,trigger){opened={event,trigger};}}};
  const context = vm.createContext({document, window, DOMParser, URL, Intl, AbortSignal, Date:Clock,
    setInterval(fn) {tick = fn;}, clearInterval() {}, fetch:async url => {
      if (mode === 'offline' || (mode === 'saved' && String(url).includes('workers.dev'))) throw Error('offline');
      return {ok:true, json:async()=>({events,rangeStart:'2025-01-01',rangeEnd:'2029-01-01',updatedAt:'2026-12-04T17:00:00Z'})};
    }});
  vm.runInContext(feed, context);
  vm.runInContext(descriptionSource, context);
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  return {document, window, tick, get opened() {return opened;}, offline() {mode = 'offline';}, live() {mode = 'live';}};
}
test('homepage shows three chronological current events, safe text and one verified action per card', async () => {
  const {document} = await setup([
    event('Fourth', '2026-12-09'),
    event('Later', '2026-12-06T19:00:00-05:00'),
    event('Expired', '2026-12-03T19:00:00-05:00'),
    event('<b>Concert</b>', '2026-12-04T19:00:00-05:00', {end:'2026-12-04T21:00:00-05:00', location:'High School', url:'https://calendar.google.com/calendar/event?eid=test'}),
    event('Help', '2026-12-04', {allDay:true,end:'2026-12-05',id:'help@google.com/2026-12-04',description:'Help out\n[volunteer]'}),
    event('Invalid', 'not a date')
  ]);
  const cards = [...document.querySelectorAll('.coming-up-card')];
  assert.deepEqual(cards.map(card=>card.querySelector('h3').textContent), ['Help','<b>Concert</b>','Later']);
  assert.equal(cards.length, 3);
  assert(cards.every(card=>card.querySelectorAll('a,button').length === 1));
  assert.equal(cards[0].querySelector('a').textContent, 'Volunteer');
  const url = new URL(cards[0].querySelector('a').href);
  assert.equal(url.pathname, '/arts-angels-north-shore/volunteer-opportunities/');
  assert.equal(decodeURIComponent(url.hash.slice(1)), 'opportunity-help%40google.com%2F2026-12-04');
  assert.equal(cards[1].querySelector('button').textContent, 'See details');
  assert.match(cards[1].textContent,/7:00 PM – 9:00 PM Eastern/);
  assert.match(cards[0].textContent,/All day/);
  assert.equal(cards[2].querySelector('.coming-up-location'),null);
  assert.equal(cards[2].querySelector('a'), null);
  assert.equal(cards[2].querySelector('button').getAttribute('aria-haspopup'), 'dialog');
  assert.equal(document.querySelector('.coming-up-list b'),null);
  assert.doesNotMatch(document.querySelector('.coming-up').textContent,/\[volunteer\]/i);
  assert(document.querySelector('.coming-up').compareDocumentPosition(document.querySelector('h2:not(#coming-up-heading)')) & 4);
});
test('empty, unavailable and saved feeds retain a full calendar link and recover', async () => {
  for (const mode of ['live','saved','offline']) {
    const state = await setup([], mode);
    assert(state.document.querySelector('.coming-up-calendar[href="/calendar/"]'));
    assert.match(state.document.getElementById('coming-up-status').textContent, mode === 'offline' ? /could not be loaded/ : /No upcoming/);
  }
  const events = [event('Saved', '2026-12-05T19:00:00-05:00')];
  const state = await setup(events, 'saved');
  assert.match(state.document.getElementById('coming-up-status').textContent,/Showing saved/);
  state.offline(); await state.tick();
  assert.equal(state.document.querySelectorAll('.coming-up-card').length,1);
  assert.match(state.document.getElementById('coming-up-status').textContent,/delayed/);
  state.live(); events.splice(0); await state.tick();
  assert.equal(state.document.querySelectorAll('.coming-up-card').length,0);
  assert.match(state.document.getElementById('coming-up-status').textContent,/No upcoming/);
});
test('shared dates retain ongoing multi-day events, exclusive ends and Eastern day boundaries', async () => {
  const {window} = await setup([]);
  const events = [
    event('Ended', '2026-12-02', {allDay:true,end:'2026-12-04'}),
    event('Ongoing', '2026-12-03', {allDay:true,end:'2026-12-06'}),
    event('Midnight', '2026-12-05T00:00:00-05:00'),
    event('Today', '2026-12-04T23:00:00-05:00')
  ];
  assert.deepEqual([...window.artsCalendarFeed.upcoming(events)].map(event=>event.title),['Ongoing','Today','Midnight']);
  assert.match(window.artsCalendarFeed.when(events[1]), /December 3, 2026 – December 5, 2026 · All day/);
});

test('See details invokes the shared modal without navigation', async () => {
  const state = await setup([event('Concert', '2026-12-05T19:00:00-05:00')]);
  const button = state.document.querySelector('.coming-up-card button');
  button.click();
  assert.equal(state.opened.event.title, 'Concert');
  assert.equal(state.opened.trigger, button);
});
