// Build the site and start npm run dev, then: node tests/event-share.browser.mjs
import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {normalize} from '../calendar-worker/index.js';
const base='http://127.0.0.1:4173/arts-angels-north-shore/';
const now=new Date('2026-12-08T17:00:00Z');
const live='https://example.com/live?show=series&ticket=1#watch';
const tickets='https://example.com/tickets?show=matinee#reserve';
const ics=moved=>`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:concert@google.com\r\nDTSTART:20261209T000000Z\r\nDTEND:20261209T020000Z\r\nRRULE:FREQ=DAILY;COUNT=2\r\nSUMMARY:Winter Concert\r\nDESCRIPTION:Livestream: ${live}\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:matinee@google.com\r\nDTSTART:20261208T190000Z\r\nDTEND:20261208T210000Z\r\nSUMMARY:Winter Concert\r\nDESCRIPTION:Tickets: ${tickets}\r\nEND:VEVENT\r\n${moved?'BEGIN:VEVENT\r\nUID:concert@google.com\r\nRECURRENCE-ID:20261210T000000Z\r\nDTSTART:20270116T000000Z\r\nDTEND:20270116T020000Z\r\nSUMMARY:Winter Concert\r\nDESCRIPTION:Livestream: '+live+'\r\nEND:VEVENT\r\n':''}END:VCALENDAR`;
const fixture=moved=>normalize(ics(moved),now);
const key=event=>new URL(event.url).searchParams.get('eid');
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
 for(const width of [1280,390]) {
  const context=await browser.newContext({viewport:{width,height:900},permissions:['clipboard-read','clipboard-write']});
  let data=fixture(false),mode='live';const blocked=new Map(),errors=[];
  context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
  await context.route('**/events',async route=>{
   const block=blocked.get(route.request().frame().page());
   if(block){block.entered=true;await block.promise;}
   if(mode!=='live')return route.abort();
   return route.fulfill({json:data,headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await context.route('**/calendar-events.json',route=>mode==='offline'?route.abort():route.fulfill({json:data}));
  async function newPage(){const page=await context.newPage();await page.clock.install({time:now});return page;}
  async function copy(page){
   const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'Copy event link'}).click();
   await expect(dialog.getByRole('status')).toHaveText('Event link copied.');
   const url=await page.evaluate(()=>navigator.clipboard.readText());
   assert.equal(new URL(url).origin,new URL(base).origin);
   assert.equal(new URL(url).pathname,new URL(base+'calendar/').pathname);
   return url;
  }
  async function fresh(url,event,action,month='December 2026'){
   const page=await newPage();let release;
   const block={entered:false,promise:new Promise(resolve=>release=resolve)};blocked.set(page,block);
   await page.goto(url,{waitUntil:'domcontentloaded'});
   await expect.poll(()=>block.entered).toBe(true);
   await expect(page.locator('dialog[open]')).toHaveCount(0);
   release();
   const modal=page.getByRole('dialog',{name:event.title,exact:true});await expect(modal).toBeVisible();
   const date=new Date(event.start);
   await expect(modal.locator('.event-detail-date')).toContainText(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'long',month:'long',day:'numeric',year:'numeric'}).format(date));
   await expect(modal.locator('.event-detail-time')).toContainText(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'}).format(date));
   await expect(modal.locator('.event-description-link')).toHaveAttribute('href',action);
   await expect(page.locator('#calendar-month-heading')).toHaveText(month);
   const share=await copy(page);assert.equal(share,url);
   await page.keyboard.press('Escape');
   await expect(page.locator(`.calendar-agenda-event[data-event-key="${key(event)}"]`)).toBeFocused();
   return page;
  }
  const home=await newPage();await home.goto(base);
  if(width<=599)await home.locator('.coming-up-toggle').click();
  await expect(home.locator('.coming-up-card')).toHaveCount(3);
  const shared=[];
  for(let index=0;index<3;index++){
   const button=home.locator('.coming-up-card').nth(index).getByRole('button',{name:'See details'});await button.click();
   const url=await copy(home);assert.equal(new URL(url).searchParams.get('event'),key(data.events[index]));shared.push(url);
   const pasted=await fresh(url,data.events[index],index===0?tickets:live);await pasted.close();
   await home.getByRole('button',{name:'Close event details'}).click();await expect(button).toBeFocused();
  }
  assert.equal(new Set(shared).size,3);
  const calendar=await newPage();await calendar.goto(base+'calendar/');
  await expect(calendar.locator('#calendar-body')).toBeVisible();
  if(width>600){
   const grid=calendar.locator(`.calendar-grid-event[data-event-key="${key(data.events[1])}"]`);await grid.click();
   assert.equal(await copy(calendar),shared[1]);
   await calendar.getByRole('button',{name:'Close event details'}).click();await expect(grid).toBeFocused();
  }
  await calendar.locator('[data-date="2026-12-08"]').click();
  const button=calendar.locator('.calendar-agenda-event').nth(1);await button.click();
  await expect(calendar.locator('.event-detail-time')).toContainText('7:00 PM');
  const fromCalendar=await copy(calendar);assert.equal(fromCalendar,shared[1]);
  const pasted=await fresh(fromCalendar,data.events[1],live);await pasted.close();
  await calendar.keyboard.press('Escape');await expect(button).toBeFocused();
  data=fixture(true);
  const moved=data.events.find(event=>event.start.startsWith('2027-01-15'));
  const rescheduled=await fresh(shared[2],moved,live,'January 2027');await rescheduled.close();
  data=fixture(false);
  for(const id of ['removed_event','<script>bad</script>','']){
   const invalid=await newPage();await invalid.goto(base+'calendar/?event='+encodeURIComponent(id));
   await expect(invalid.locator('#calendar-share-status')).toBeVisible();
   await expect(invalid.locator('#calendar-body')).toBeVisible();await expect(invalid.locator('dialog[open]')).toHaveCount(0);
   await invalid.getByRole('button',{name:'Next month'}).click();await expect(invalid.locator('#calendar-month-heading')).toHaveText('January 2027');await invalid.close();
  }
  mode='offline';const unavailable=await newPage();await unavailable.goto(shared[1]);
  await expect(unavailable.locator('#calendar-share-status')).toContainText('could not be loaded');
  await expect(unavailable.getByRole('button',{name:'Try again'})).toBeVisible();
  mode='live';await unavailable.getByRole('button',{name:'Try again'}).click();
  await expect(unavailable.getByRole('dialog')).toBeVisible();await unavailable.close();
  const manual=await newPage();
  await manual.addInitScript(({reject})=>Object.defineProperty(navigator,'clipboard',{value:reject?{writeText:()=>Promise.reject(Error('denied'))}:undefined}),{reject:width===1280});
  await manual.goto(shared[1]);const modal=manual.getByRole('dialog');await expect(modal).toBeVisible();
  await modal.getByRole('button',{name:'Copy event link'}).click();
  const input=modal.getByRole('textbox',{name:'Event link',exact:true});
  await expect(input).toBeFocused();await expect(input).toHaveValue(shared[1]);
  assert(await input.evaluate(el=>el.selectionStart===0&&el.selectionEnd===el.value.length));
  await expect(modal.getByRole('status')).toHaveText('Select and copy the event link below.');
  await modal.getByRole('button',{name:'Close event details'}).focus();await manual.keyboard.press('Shift+Tab');await expect(input).toBeFocused();
  await manual.keyboard.press('Tab');await expect(modal.getByRole('button',{name:'Close event details'})).toBeFocused();
  await modal.screenshot({path:`/private/tmp/aans-event-share-${width}.png`});
  assert(await manual.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await manual.keyboard.press('Escape');await expect(manual.locator('.calendar-agenda-event').nth(1)).toBeFocused();
  await home.close();await calendar.close();await manual.close();
  assert.deepEqual(errors,[]);await context.close();
  console.log(`Share/copy/fresh-tab exact occurrences, moved recurrence, invalid IDs, unavailable/recovery, manual fallback and focus passed at ${width}px`);
 }
}finally{await browser.close();}
