// Run after building the site and starting npm run dev: node tests/coming-up.browser.mjs
import {chromium, expect} from '@playwright/test';
import assert from 'node:assert/strict';

const base = 'http://127.0.0.1:4173/arts-angels-north-shore/';
const browser = await chromium.launch({channel:'chrome', headless:true});
const data = events => ({events,rangeStart:'2025-01-01',rangeEnd:'2029-01-01',updatedAt:'2026-12-04T17:00:00Z'});
const event = (title, start, extra = {}) => ({title,start,description:'',...extra});
const events = [
  event('Later concert','2026-12-08T19:00:00-05:00'),
  event('Expired','2026-12-02T19:00:00-05:00'),
  event('Winter concert','2026-12-05T19:00:00-05:00',{end:'2026-12-05T21:00:00-05:00',location:'North Shore High School',description:('Full concert details. Bring family and friends.\n\n'.repeat(70))+'End of the public description.',url:'https://calendar.google.com/calendar/event?eid=fixture'}),
  event('Art show volunteers','2026-12-04',{allDay:true,end:'2026-12-05',id:'help@google.com/2026-12-04',description:'Help at the art show.\n[volunteer]'}),
  event('Fourth event','2026-12-10T19:00:00-05:00')
];
async function pageFor(width, mode, content = events) {
  const page = await browser.newPage({viewport:{width,height:950}});
  await page.clock.install({time:new Date('2026-12-04T17:00:00Z')});
  const errors = [];
  page.on('pageerror', error=>errors.push(error.message));
  if (mode) {
    await page.route('**/events', route => mode === 'live'
      ? route.fulfill({json:data(content),headers:{'Access-Control-Allow-Origin':'*'}})
      : route.abort());
    await page.route('**/calendar-events.json', route => mode === 'offline'
      ? route.abort() : route.fulfill({json:data(content)}));
  }
  await page.goto(base);
  return {page,errors};
}
try {
  const actual = await pageFor(1280);
  await expect(actual.page.locator('#coming-up-status')).not.toHaveText('Loading upcoming events…',{timeout:45000});
  console.log('Actual feed:', await actual.page.locator('.coming-up').innerText());
  await actual.page.locator('.coming-up').screenshot({path:'/private/tmp/aans-coming-up-live.png'});
  assert.deepEqual(actual.errors,[]);
  await actual.page.close();
  for (const width of [1280,600,599,390,320]) {
    const {page,errors} = await pageFor(width,'live');
    const cards = page.locator('.coming-up-card');
    await expect(cards).toHaveCount(3);
    const toggle = page.locator('.coming-up-toggle');
    if (width <= 599) {
      await expect(toggle).toHaveAttribute('aria-expanded','false');
      await expect(page.locator('#coming-up-content')).toBeHidden();
      await page.locator('.coming-up').screenshot({path:`/private/tmp/aans-coming-up-collapsed-${width}.png`});
      const chevron = await page.locator('.coming-up-chevron').evaluate(el=>getComputedStyle(el).transform);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded','true');
      await expect(page.locator('#coming-up-content')).toBeVisible();
      assert.notEqual(await page.locator('.coming-up-chevron').evaluate(el=>getComputedStyle(el).transform), chevron);
    } else {
      await expect(toggle).toHaveAttribute('aria-expanded','true');
      await expect(toggle).toBeDisabled();
    }
    assert.deepEqual(await cards.locator('h3').allTextContents(),['Art show volunteers','Winter concert','Later concert']);
    await expect(cards.nth(1)).toContainText('7:00 PM – 9:00 PM Eastern');
    await expect(cards.nth(2).locator('.coming-up-location')).toHaveCount(0);
    await expect(cards.nth(2).locator('button')).toHaveText('See details');
    for (const card of await cards.all()) await expect(card.locator('a,button')).toHaveCount(1);
    assert(!/\[volunteer\]/i.test(await page.locator('.coming-up').innerText()));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    const boxes = await cards.evaluateAll(cards=>cards.map(card=>({x:card.offsetLeft,y:card.offsetTop})));
    assert(width > 781 ? boxes.every(box=>box.y === boxes[0].y) : boxes[0].y < boxes[1].y && boxes[1].y < boxes[2].y);
    await page.locator('.coming-up').screenshot({path:`/private/tmp/aans-coming-up-${width}.png`});
    const details = cards.nth(1).getByRole('button',{name:'See details',exact:true});
    const beforeURL = page.url();
    await details.click();
    const modal = page.getByRole('dialog',{name:'Winter concert',exact:true});
    await expect(modal).toBeVisible();
    assert.equal(page.url(),beforeURL);
    assert.equal(page.context().pages().length,1);
    await expect(modal.locator('.event-detail-row')).toHaveCount(5);
    await expect(modal.locator('.event-detail-row svg')).toHaveCount(5);
    await expect(modal.locator('.event-detail-date')).toContainText('Saturday, December 5, 2026');
    await expect(modal.locator('.event-detail-time')).toContainText('7:00 PM – 9:00 PM Eastern');
    await expect(modal.locator('.event-detail-description')).toContainText('End of the public description.');
    assert(await modal.locator('.event-details-fields').evaluate(el=>el.scrollHeight > el.clientHeight));
    const close = modal.getByRole('button',{name:'Close event details'});
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(modal.getByRole('button',{name:'Copy event link'})).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.clock.fastForward(31000);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(details).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(modal).toBeVisible();
    await modal.screenshot({path:`/private/tmp/aans-event-modal-${width}.png`});
    await close.click();
    await expect(details).toBeFocused();
    const missing = cards.nth(2).getByRole('button',{name:'See details'});
    await missing.click();
    const sparseModal = page.getByRole('dialog',{name:'Later concert',exact:true});
    await expect(sparseModal.locator('.event-detail-row')).toHaveCount(2);
    await expect(sparseModal.locator('.event-detail-location,.event-detail-description,.event-detail-link')).toHaveCount(0);
    await sparseModal.getByRole('button',{name:'Close event details'}).click();
    await expect(missing).toBeFocused();
    if (width <= 599) {
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded','false');
      await expect(page.locator('#coming-up-content')).toBeHidden();
      await page.setViewportSize({width:1280,height:950});
      await expect(page.locator('#coming-up-content')).toBeVisible();
      await page.setViewportSize({width,height:950});
      await expect(page.locator('#coming-up-content')).toBeHidden();
      await toggle.click();
    }
    await cards.first().getByRole('link',{name:'Volunteer',exact:true}).click();
    await expect(page.locator('.volunteer-opportunity')).toHaveCount(1);
    await expect.poll(()=>page.evaluate(()=>{
      const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      return target?.querySelector('h2').textContent === 'Art show volunteers' && target.getBoundingClientRect().top >= 0 && target.getBoundingClientRect().top < innerHeight;
    })).toBe(true);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(`Homepage and volunteer navigation passed at ${width}px`);
  }
  for (const width of [1280,390]) {
    const {page,errors} = await pageFor(width,'live');
    await page.goto(base+'calendar/');
    await expect(page.locator('#calendar-body')).toBeVisible();
    const agenda = page.locator('.calendar-agenda-event').first();
    await agenda.click();
    const modal = page.getByRole('dialog',{name:'Art show volunteers',exact:true});
    await expect(modal).toBeVisible();
    await expect(modal.locator('.event-detail-time')).toContainText('All day');
    assert(!/\[volunteer\]/i.test(await modal.innerText()));
    await page.keyboard.press('Escape');
    await expect(agenda).toBeFocused();
    if (width > 600) {
      await page.locator('.calendar-grid-event').filter({hasText:'Winter concert'}).click();
    } else {
      await page.locator('[data-date="2026-12-05"]').click();
      await page.locator('.calendar-agenda-event').first().click();
    }
    const concert = page.getByRole('dialog',{name:'Winter concert',exact:true});
    await expect(concert).toBeVisible();
    await expect(concert.locator('.event-detail-row')).toHaveCount(5);
    await concert.getByRole('button',{name:'Close event details'}).click();
    assert.equal(await page.locator('dialog.event-details').count(),1);
    await page.goto(base+'calendar/Arts-angels-calendar/');
    await expect(page.locator('#calendar-body')).toBeVisible();
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(`Calendar grid/agenda and legacy calendar entry passed at ${width}px`);
  }
  for (const [mode,content,message] of [['live',[],/No upcoming/],['saved',events,/Showing saved/],['offline',events,/could not be loaded/]]) {
    const {page,errors} = await pageFor(390,mode,content);
    await expect(page.locator('#coming-up-status')).toHaveText(message);
    await page.locator('.coming-up-toggle').click();
    await page.getByRole('link',{name:'Full calendar'}).click();
    await expect(page.locator('.arts-calendar')).toBeVisible();
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(`${mode} fallback passed`);
  }
} finally {await browser.close();}
