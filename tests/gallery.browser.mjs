// Build _site at / and serve it on localhost:4173; baseline is optional on :4174.
import {chromium, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const browser = await chromium.launch({channel:'chrome',headless:true});
const results=[];
try {
  for (const mode of (process.env.GALLERY_AFTER_ONLY ? ['after'] : ['before','after'])) for (const width of [1280,390]) {
    const context=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:width===390?3:1});
    const page=await context.newPage();
    const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const base=`http://127.0.0.1:${mode==='before'?4174:Number(process.env.GALLERY_PORT||4173)}`;
    await page.goto(base+'/');
    if(width===390) await page.locator('.wp-block-navigation__responsive-container-open').first().click();
    await page.getByRole('link',{name:'Gallery',exact:true}).first().click();
    await expect(page).toHaveURL(base+'/gallery/');
    const images=page.locator('.gallery-grid img');await expect(images).toHaveCount(19);
    await page.waitForTimeout(1000);
    const initial=await images.evaluateAll(imgs=>imgs.map(i=>({src:i.currentSrc,loaded:i.complete&&i.naturalWidth>0,top:i.getBoundingClientRect().top,loading:i.loading})));
    const previews=await images.evaluateAll(imgs=>imgs.map(i=>i.dataset.previewSrc).filter(Boolean));
    if(mode==='after') {
      assert.equal(initial.filter(i=>i.loading==='eager').length,1);
      assert(initial.some(i=>!i.loaded),'below-fold tiles defer loading');
      assert(await images.evaluateAll(imgs=>imgs.every(i=>i.width>0&&i.getAttribute('width')&&i.getAttribute('height'))));
      const fetched=await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>r.name));
      assert(!previews.some(src=>fetched.includes(base+src)),'lightbox images must not load before open');
      assert(!fetched.some(src=>/\/uploads\/gallery\/.*\.png/.test(src)),'original uploads must not load');
    }
    for(const image of await images.all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(()=>image.evaluate(i=>i.complete&&i.naturalWidth>0)).toBe(true);
    }
    const sources=await images.evaluateAll(imgs=>imgs.map(i=>i.currentSrc));
    const entries=await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>({url:r.name,bytes:r.encodedBodySize})));
    const gallery=entries.filter(r=>sources.includes(r.url));
    const uploadIndexes=await images.evaluateAll(imgs=>imgs.map((i,index)=>/Church interior|Exterior of Schönbrunn|Church exterior|Snowy fountian|View of Salzburg|Germany-Austria/.test(i.alt)?index:-1).filter(i=>i>=0));
    const uploadSources=uploadIndexes.map(i=>sources[i]);
    results.push({mode,width,dpr:width===390?3:1,initialLoaded:initial.filter(i=>i.loaded).length,galleryBytes:gallery.reduce((n,r)=>n+r.bytes,0),sixUploadBytes:gallery.filter(r=>uploadSources.includes(r.url)).reduce((n,r)=>n+r.bytes,0)});
    assert.equal(gallery.length,19);
    if(mode==='after') {
      await page.evaluate(()=>scrollTo(0,0));
      await page.screenshot({path:`/private/tmp/aans-gallery-${width}.png`,fullPage:true});
      const first=images.first();await first.focus();await page.keyboard.press('Enter');
      let dialog=page.locator('dialog.image-preview');await expect(dialog).toBeVisible();
      await expect.poll(()=>dialog.locator('img').evaluate(i=>i.complete&&i.naturalWidth>0)).toBe(true);
      assert.equal(await dialog.locator('img').getAttribute('src'),await first.getAttribute('data-preview-src'));
      await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(first).toBeFocused();
      await page.keyboard.press('Space');await expect(dialog).toBeVisible();
      await dialog.getByRole('button',{name:'Close image preview'}).click();await expect(first).toBeFocused();
      await first.click();await expect(dialog).toBeVisible();
      await page.mouse.click(1,1);await expect(dialog).toHaveCount(0);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const tile=await first.evaluate(i=>i.currentSrc);
      const preview=await first.getAttribute('data-preview-src');
      await page.route(base+preview,route=>route.abort());
      await first.click();await expect(dialog).toBeVisible();
      await expect.poll(()=>dialog.locator('img').evaluate(i=>i.complete&&i.naturalWidth>0&&i.src===document.querySelector('.gallery-grid img').currentSrc)).toBe(true);
      await page.keyboard.press('Escape');
      await page.route('**/gallery/optimized/*-*.webp',route=>route.request().url().includes(tile.split('/').at(-1).split('-')[0])?route.abort():route.continue());
      await page.reload();
      await expect.poll(()=>images.first().evaluate(i=>i.complete&&i.naturalWidth>0&&i.src.endsWith('/gallery/image-unavailable.svg'))).toBe(true);
    }
    assert.deepEqual(errors,[]);
    await context.close();
  }
} finally {await browser.close();}
console.log(JSON.stringify(results,null,2));
writeFileSync('/private/tmp/aans-gallery-measurements.json',JSON.stringify(results,null,2));
