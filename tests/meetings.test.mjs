import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {parseHTML,DOMParser} from 'linkedom';
const descriptionSource = await readFile(new URL('../public/event-description.js',import.meta.url),'utf8');
const detailsSource = await readFile(new URL('../public/event-details.js',import.meta.url),'utf8');
const source = await readFile(new URL('../public/meetings.js', import.meta.url), 'utf8');
async function render(events, ok = true) {
  const {document} = parseHTML('<span id="meeting-date"></span><p id="meeting-time" hidden></p><p id="meeting-location" hidden></p><div id="meeting-description" hidden></div><a id="meeting-link" href="/calendar/">View Calendar</a>');
  document.currentScript = {src: 'https://example.com/site/meetings.js?v=1'};
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : ['2026-12-03T17:00:00Z'])); } }
  const context = vm.createContext({document, DOMParser, Date: Clock, Intl, URL, window: {artsCalendarFeed: {
    subscribe(onData, onError) { if (ok) onData({events}); else onError(new Error('offline'), false); }
  }}});
  vm.runInContext(descriptionSource,context);
  vm.runInContext(detailsSource,context);
  vm.runInContext(source,context);
  await new Promise(resolve => setImmediate(resolve));
  return document;
}
const event = (start, description = '[Meeting]', extra = {}) => ({start, description, allDay: false, location: 'High School', url: 'https://calendar.google.com/calendar/event?eid=test', ...extra});
test('selects the soonest future description match, ignores past events and title-only matches', async () => {
  const doc = await render([event('2026-12-10T19:00:00-05:00'), event('2026-12-01T19:00:00-05:00'), event('2026-12-03T11:00:00-05:00'), event('2026-12-04T19:00:00-05:00', 'Concert', {title: 'Meeting'}), event('2026-12-05T19:00:00-05:00', ' [meeting] ')]);
  assert.equal(doc.getElementById('meeting-date').textContent, 'Saturday, December 5, 2026');
  assert.equal(doc.getElementById('meeting-time').textContent, '7:00 PM Eastern');
  assert.equal(doc.getElementById('meeting-location').textContent, 'High School');
  assert.equal(doc.getElementById('meeting-link').textContent, 'View Meeting');
  assert.equal(doc.getElementById('meeting-link').href, 'https://artsangelsns.org/calendar/?event=test');
});
test('handles all-day meetings on today in Eastern time', async () => {
  const doc = await render([event('2026-12-03', '[Meeting]', {allDay: true})]);
  assert.equal(doc.getElementById('meeting-date').textContent, 'Thursday, December 3, 2026');
  assert.equal(doc.getElementById('meeting-time').textContent, 'All day');
});
test('provides empty and failed calendar states', async () => {
  assert.equal((await render([])).getElementById('meeting-date').textContent, 'No upcoming meeting scheduled.');
  const doc = await render([], false);
  assert.match(doc.getElementById('meeting-date').textContent, /unavailable/);
  assert.equal(doc.getElementById('meeting-link').getAttribute('href'), '/calendar/');
  assert.equal(doc.getElementById('meeting-time').hidden, true);
});

test('Meeting metadata survives added description links and exposes shared buttons', async () => {
  const doc = await render([event('2026-12-05T19:00:00-05:00','[Meeting]\nJoin us.\nLivestream: https://example.com/watch?x=1&amp;y=2#live')]);
  assert.equal(doc.getElementById('meeting-description').hidden,false);
  const link = doc.querySelector('.event-description-link');
  assert.equal(link.textContent,'Livestream');
  assert.equal(link.getAttribute('href'),'https://example.com/watch?x=1&y=2#live');
  assert.match(doc.getElementById('meeting-description').textContent,/Join us/);
  assert.doesNotMatch(doc.getElementById('meeting-description').textContent,/Meeting|https:/);
});

test('plain Meeting is no longer a tag and inactive meetings are skipped', async () => {
  const doc = await render([event('2026-12-04T19:00:00-05:00', 'Meeting'), event('2026-12-05T19:00:00-05:00', '', {meeting:true, status:'Canceled'}), event('2026-12-06T19:00:00-05:00', '', {meeting:true, status:'Postponed'}), event('2026-12-10T19:00:00-05:00', '', {meeting:true})]);
  assert.equal(doc.getElementById('meeting-date').textContent, 'Thursday, December 10, 2026');
});
