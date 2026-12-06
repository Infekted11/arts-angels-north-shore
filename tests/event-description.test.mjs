import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {parseHTML, DOMParser} from 'linkedom';
import {normalize} from '../calendar-worker/index.js';

const source = await readFile(new URL('../public/event-description.js',import.meta.url),'utf8');
const stream = 'https://www.youtube.com/watch?v=Y-6I_NiD8_E&list=PLL6siUYFNtHs&index=4';
function render(description, extra={}) {
  const {document}=parseHTML('<html><body><div id="description"></div></body></html>');
  const window={};
  vm.runInNewContext(source,{document,window,DOMParser,URL});
  const container=document.getElementById('description');
  const tokens=window.artsEventDescription.render(container,{description,...extra});
  return {container,tokens};
}
test('concert link retains every query parameter and becomes a Livestream button',()=>{
  const {container}=render('Livestream: '+stream.replaceAll('&','&amp;'));
  const link=container.querySelector('a');
  assert.equal(link.textContent,'Livestream');
  assert.equal(link.getAttribute('href'),stream);
  assert.equal(link.className,'event-description-link');
  assert.equal(container.textContent,'Livestream');
});
test('distinct plain and HTML links keep description order, labels, line breaks and exact destinations',()=>{
  const {container}=render('',{descriptionSource:'Before\nLivestream: '+stream+'\n<p>Then <a href="https://Example.com:443/Join?x=%2F&amp;y=2#Live">Join the call</a> together.</p>\nhttps://example.org/info#section\nAgain '+stream+'\nAfter\n[volunteer]'});
  const links=[...container.querySelectorAll('a')];
  assert.deepEqual(links.map(link=>link.textContent),['Livestream','Join the call','example.org']);
  assert.deepEqual(links.map(link=>link.getAttribute('href')),[stream,'https://Example.com:443/Join?x=%2F&y=2#Live','https://example.org/info#section']);
  assert.match(container.textContent,/Before\nLivestream\n/);
  assert.match(container.textContent,/Then Join the call together\./);
  assert.match(container.textContent,/After/);
  assert.doesNotMatch(container.textContent,/https?:|\[volunteer\]/i);
});
test('unsafe and malformed links never become buttons or inject HTML',()=>{
  const {container}=render('<script>globalThis.pwned=true</script><img src=x onerror="bad()"><a href="javascript:alert(1)">Unsafe</a>\n<a href="data:text/html,bad">Data</a>\n<a href="https://">Broken</a>\nhttps://example.com/%GG\nhttps://[bad\n<a href="https://good.example/a?x=1&amp;y=2#ok" onclick="bad()">Safe</a>');
  assert.equal(container.querySelectorAll('a').length,1);
  assert.equal(container.querySelector('a').getAttribute('href'),'https://good.example/a?x=1&y=2#ok');
  assert.equal(container.querySelector('a').getAttribute('onclick'),null);
  assert.equal(container.querySelector('script,img'),null);
  assert.match(container.textContent,/Unsafe/);
});
test('no-link descriptions retain text and line breaks without buttons',()=>{
  const {container}=render('First line\n\nSecond line\n[volunteer]');
  assert.equal(container.textContent,'First line\n\nSecond line');
  assert.equal(container.querySelectorAll('a').length,0);
});
test('plain query names that resemble entities retain their exact characters',()=>{
  const url='https://example.com/watch?x=1&copy=2&not=3&reg=4#live';
  assert.equal(render(url).container.querySelector('a').getAttribute('href'),url);
  const punctuation='https://example.com/a(b)?note=wow!#section.';
  assert.equal(render(punctuation).container.querySelector('a').getAttribute('href'),punctuation);
});
test('worker sync preserves labeled-link source while retaining plain metadata',()=>{
  const html='Meeting<br>Livestream: <a href="'+stream.replaceAll('&','&amp;')+'">Watch the concert</a><br>[volunteer]';
  const ics='BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:concert@google.com\r\nDTSTART:20261208T190000Z\r\nDESCRIPTION:'+html+'\r\nEND:VEVENT\r\nEND:VCALENDAR';
  const event=normalize(ics,new Date('2026-12-05T12:00:00Z')).events[0];
  assert.equal(event.descriptionSource,html);
  assert.match(event.description,/Meeting\nLivestream:/);
  assert.match(event.description,/\[volunteer\]$/);
  const {container}=render(event.description,event);
  assert.equal(container.querySelector('a').textContent,'Watch the concert');
  assert.equal(container.querySelector('a').getAttribute('href'),stream);
});
