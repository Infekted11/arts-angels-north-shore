// Build with scripts/build-pages.py and start npm run dev before running this file.
import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalize} from '../calendar-worker/index.js';
const base='http://127.0.0.1:4173/arts-angels-north-shore/';
const stream='https://www.youtube.com/watch?v=Y-6I_NiD8_E&list=PLL6siUYFNtHs&index=4';
const now=new Date('2026-12-05T17:00:00Z');
function fixture(description,title='Concert') {
 const value=description.replaceAll('\\','\\\\').replaceAll('\n','\\n');
 return normalize(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:links@google.com\r\nDTSTART:20261209T000000Z\r\nDTEND:20261209T020000Z\r\nSUMMARY:${title}\r\nDESCRIPTION:${value}\r\nEND:VEVENT\r\nEND:VCALENDAR`,now);
}
// The exact real example also works offline, without changing public snapshots.
const real=process.env.AANS_SYNCED_CALENDAR ? JSON.parse(await readFile(process.env.AANS_SYNCED_CALENDAR,'utf8')) : fixture('Livestream: '+stream.replaceAll('&','&amp;'),'MS Winter Concert - Band');
const browser=await chromium.launch({channel:'chrome',headless:true});
async function links(container,expected) {
 const buttons=container.locator('.event-description-link');
 await expect(buttons).toHaveCount(expected.length);
 assert.deepEqual(await buttons.evaluateAll(items=>items.map(link=>[link.textContent,link.getAttribute('href')])),expected);
 assert.equal(await container.locator('script,img,iframe,[onclick]').count(),0);
 if(expected.length) assert(!/https?:\/\//i.test(await container.innerText()));
}
try {
 for(const width of [1280,390]) {
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.clock.install({time:now});
  let data=real; const errors=[]; const unwanted=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.url().includes('should-not-load'))unwanted.push(request.url());});
  await page.route('**/events',route=>route.fulfill({json:data,headers:{'Access-Control-Allow-Origin':'*'}}));
  await page.route('**/calendar-events.json',route=>route.fulfill({json:data}));
  async function home() {
   await page.goto(base);
   if(width<=599)await page.locator('.coming-up-toggle').click();
   await expect(page.locator('.coming-up-card').first()).toBeVisible();
  }
  async function calendar(title) {
   await page.goto(base+'calendar/');
   await expect(page.locator('#calendar-body')).toBeVisible();
   if(width>600)await page.locator('.calendar-grid-event').filter({hasText:title}).first().click();
   else {await page.locator('[data-date="2026-12-08"]').click();await page.locator('.calendar-agenda-event').filter({hasText:title}).first().click();}
   const modal=page.getByRole('dialog',{name:title,exact:true});
   await expect(modal).toBeVisible(); return modal;
  }
  await home();
  const realCard=page.locator('.coming-up-card').filter({hasText:'MS Winter Concert - Band'});
  await links(realCard.locator('.coming-up-description-links'),[['Livestream',stream]]);
  const realDetail=realCard.getByRole('button',{name:'See details'});
  // If editors tag the concert for volunteers, preserve that action instead.
  if(await realDetail.count()) {
   await realDetail.click();
   await links(page.locator('.event-detail-description'),[['Livestream',stream]]);
   await page.keyboard.press('Escape');await expect(realDetail).toBeFocused();
  } else await expect(realCard.getByRole('link',{name:'Volunteer',exact:true})).toBeVisible();
  const actualModal=await calendar('MS Winter Concert - Band');
  await links(actualModal.locator('.event-detail-description'),[['Livestream',stream]]);
  await actualModal.screenshot({path:`/private/tmp/aans-livestream-${width}.png`});
  await actualModal.getByRole('button',{name:'Close event details'}).click();
  const cases=[
   ['Multiple','Welcome\nTickets: https://example.com/tickets?x=1&amp;y=2#reserve\nThen https://example.org/info\nAgain https://example.com/tickets?x=1&amp;y=2#reserve\nSee you there.',[['Tickets','https://example.com/tickets?x=1&y=2#reserve'],['example.org','https://example.org/info']]],
   ['No links','First line\n\nSecond line',[]],
   ['Labeled','<p>Watch <a href="'+stream.replaceAll('&','&amp;')+'">Watch the concert</a> together.</p>',[['Watch the concert',stream]]],
   ['Unsafe','<script>window.bad=true</script><img src="/should-not-load" onerror="window.bad=true"><a href="javascript:alert(1)">Unsafe</a>\n<a href="data:text/html,bad">Bad</a>\n<a href="https://">Broken</a>\nInfo: https://example.com/info#safe',[['Info','https://example.com/info#safe']]]
  ];
  for(const [title,description,expected] of cases) {
   data=fixture(description,title);await home();
   const card=page.locator('.coming-up-card');
   if(expected.length)await links(card.locator('.coming-up-description-links'),expected);
   else await expect(card.locator('.coming-up-description-links')).toHaveCount(0);
   const detail=card.getByRole('button',{name:'See details'});await detail.click();
   const modal=page.getByRole('dialog',{name:title,exact:true});
   await links(modal.locator('.event-detail-description'),expected);
   if(title==='No links')await expect(modal.locator('.event-description')).toHaveText('First line\n\nSecond line');
   if(title==='Labeled')await expect(modal.locator('.event-description')).toHaveText('Watch Watch the concert together.');
   assert.equal(await page.evaluate(()=>window.bad),undefined);
   await page.keyboard.press('Escape');await expect(detail).toBeFocused();
   const calendarModal=await calendar(title);
   await links(calendarModal.locator('.event-detail-description'),expected);
   await page.keyboard.press('Escape');
  }
  data=fixture('Help out.\nLivestream: '+stream+'\n[volunteer]','Volunteer concert');
  await home();
  await expect(page.getByRole('link',{name:'Volunteer',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Volunteer',exact:true}).click();
  await links(page.locator('.volunteer-description'),[['Livestream',stream]]);
  assert(!/\[volunteer\]/i.test(await page.locator('#volunteer-list').innerText()));
  data=fixture('Meeting\nJoin the conversation.\nLivestream: '+stream,'Members meeting');
  await page.goto(base+'events/');
  await expect(page.locator('#meeting-description')).toBeVisible();
  await links(page.locator('#meeting-description'),[['Livestream',stream]]);
  await expect(page.locator('#meeting-link')).toHaveText('View Meeting');
  assert.deepEqual(errors,[]);assert.deepEqual(unwanted,[]);
  await page.close();
  console.log(`Concert, multiple/no/labeled/unsafe links, volunteer action, and Events meeting passed at ${width}px`);
 }
} finally {await browser.close();}
