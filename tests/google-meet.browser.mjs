const previewURL = process.env.PREVIEW_URL || 'http://localhost:4173';
import {chromium} from '@playwright/test';
import assert from 'node:assert/strict';

const meeting = {
  id: 'google-meet-test', title: 'Membership meeting',
  start: '2027-01-25T19:00:00-05:00', end: '2027-01-25T20:00:00-05:00', allDay: false,
  location: 'North Shore High School - virtual meeting via Google Meet',
  description: '[Meeting]\nJoin with Google Meet: https://meet.google.com/qqg-rqzh-dkt\nOr dial: (US) +1 541-649-2062 PIN: 957536890#\nMore phone numbers: https://tel.meet/qqg-rqzh-dkt?pin=123\nLearn more about Meet at: https://support.google.com/meet',
  url: 'https://calendar.google.com/calendar/event?eid=meet-test'
};
let events = [meeting];
const feed = () => ({events, rangeStart:'2026-01-01', rangeEnd:'2028-01-01', updatedAt:new Date().toISOString()});
const browser = await chromium.launch({channel:'chrome', headless:true});
try {
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({time:new Date('2026-12-14T15:00:00Z')});
  await page.route('**/calendar-events.json', route => route.fulfill({json:feed()}));
  await page.route('https://arts-angels-calendar.artsangelsnorthshore.workers.dev/**', route => route.fulfill({json:feed()}));
  await page.goto(`${previewURL}/events/#meetings`);
  const trigger = page.getByRole('button', {name:'Google Meet details', exact:true});
  await trigger.click();
  const dialog = page.getByRole('dialog', {name:'Join the meeting'});
  await dialog.waitFor({state:'visible'});
  assert.match(await dialog.innerText(), /957536890#/);
  assert.equal(await dialog.getByRole('link',{name:'Join with Google Meet',exact:true}).getAttribute('href'), 'https://meet.google.com/qqg-rqzh-dkt');
  assert.equal(await dialog.getByRole('link',{name:'More phone numbers'}).getAttribute('href'), 'https://tel.meet/qqg-rqzh-dkt?pin=123');
  assert.equal(await dialog.getByRole('img',{name:'Google Meet'}).evaluate(img => img.complete && img.naturalWidth > 0), true);
  await page.clock.runFor(31000);
  assert.equal(await dialog.isVisible(), true, 'polling keeps the popup open');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
  await trigger.click();
  await dialog.getByRole('button',{name:'Close Google Meet details'}).click();
  await trigger.click();
  await page.mouse.click(5,5);
  assert.equal(await dialog.isVisible(), false);
  await page.setViewportSize({width:390,height:844});
  await trigger.click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth), false);
  await page.screenshot({path:'/tmp/aans-google-meet-mobile.png'});
  events = [];
  await page.clock.runFor(31000);
  await trigger.waitFor({state:'detached'});
  assert.match(await page.locator('#meeting-date').textContent(), /No upcoming meeting/);
  assert.deepEqual(errors, []);
  console.log('Google Meet popup passed: links, logo, refresh, keyboard, close controls, and mobile layout.');
} finally {
  await browser.close();
}
