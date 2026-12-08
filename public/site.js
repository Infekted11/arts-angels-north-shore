/* Standalone interactions; no WordPress service or runtime is required. */
for (const nav of document.querySelectorAll('nav.wp-block-navigation')) {
  const panel=nav.querySelector('.wp-block-navigation__responsive-container');
  const open=nav.querySelector('.wp-block-navigation__responsive-container-open');
  const close=nav.querySelector('.wp-block-navigation__responsive-container-close');
  const toggle=(show)=>{panel?.classList.toggle('is-menu-open',show);panel?.classList.toggle('has-modal-open',show);open?.setAttribute('aria-expanded',String(show));document.documentElement.classList.toggle('has-modal-open',show);if(show)close?.focus();else open?.focus();};
  open?.addEventListener('click',()=>toggle(true)); close?.addEventListener('click',()=>toggle(false));
  nav.addEventListener('keydown',e=>{if(e.key==='Escape')toggle(false);if(e.key==='Tab'&&panel?.classList.contains('is-menu-open')){const all=[...panel.querySelectorAll('a,button')].filter(x=>x.getClientRects().length);const first=all[0],last=all.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}});
  panel?.addEventListener('click',e=>{if(e.target.closest('a')&&panel.classList.contains('is-menu-open'))toggle(false);});
  for(const [index,button] of [...nav.querySelectorAll('.wp-block-navigation-submenu__toggle')].entries()){
    const submenu=button.parentElement.querySelector(':scope > .wp-block-navigation__submenu-container');
    button.setAttribute('aria-expanded','false');
    if(submenu){submenu.id ||= `${panel.id}-submenu-${index+1}`;button.setAttribute('aria-controls',submenu.id);}
    button.addEventListener('click',()=>{const expanded=button.getAttribute('aria-expanded')==='true';button.setAttribute('aria-expanded',String(!expanded));button.parentElement.classList.toggle('submenu-open',!expanded);});
  }
}
for(const group of document.querySelectorAll('.wp-block-tabs')){
  const tabs=[...group.querySelectorAll('[role="tab"]')],panels=[...group.querySelectorAll('[role="tabpanel"]')];
  const activate=i=>{tabs.forEach((t,j)=>{t.setAttribute('aria-selected',String(i===j));t.tabIndex=i===j?0:-1;});panels.forEach((p,j)=>p.hidden=i!==j);};
  tabs.forEach((tab,i)=>{tab.addEventListener('click',()=>activate(i));tab.addEventListener('keydown',e=>{let j=i;if(e.key==='ArrowRight')j=(i+1)%tabs.length;else if(e.key==='ArrowLeft')j=(i+tabs.length-1)%tabs.length;else if(e.key==='Home')j=0;else if(e.key==='End')j=tabs.length-1;else return;e.preventDefault();activate(j);tabs[j].focus();});});activate(0);
}
for(const item of document.querySelectorAll('.wp-block-accordion-item')){
 const button=item.querySelector('.wp-block-accordion-heading__toggle'), panel=item.querySelector('.wp-block-accordion-panel');
 if(!button||!panel)continue;
 const toggle=show=>{button.setAttribute('aria-expanded',String(show));item.classList.toggle('is-open',show);panel.hidden=!show;};toggle(false);button.addEventListener('click',()=>toggle(button.getAttribute('aria-expanded')!=='true'));
}
for(const image of document.querySelectorAll('.tiled-gallery__item img[role="button"]')){
 // Resolve relative to this script so legacy pages and Pages subpaths work too.
 const placeholder=new URL('gallery/image-unavailable.svg',document.querySelector('script[src*="site.js"]').src).href;
 const unavailable=()=>{image.removeAttribute('srcset');image.src=placeholder;};
 image.addEventListener('error',unavailable,{once:true});
 if(image.complete&&!image.naturalWidth)unavailable();
 const open=()=>{const dialog=document.createElement('dialog');dialog.className='image-preview';dialog.setAttribute('aria-label',image.alt||'Image preview');const img=document.createElement('img');img.src=image.dataset.previewSrc||image.currentSrc||image.src;img.alt=image.alt;img.addEventListener('error',()=>{img.src=image.currentSrc||placeholder;},{once:true});const close=document.createElement('button');close.className='image-preview-close';close.type='button';close.textContent='×';close.setAttribute('aria-label','Close image preview');close.addEventListener('click',()=>dialog.close());dialog.append(close,img);
 if(image.dataset.category){
   dialog.classList.add('image-preview-with-details');
   const details=document.createElement('div');details.className='image-preview-details';details.id='image-preview-details';
   const description=document.createElement('p');description.className='image-preview-description';description.textContent=image.alt;
   const category=document.createElement('p');category.className='image-preview-category';category.textContent=image.dataset.category;
   details.append(description,category);
   const catalog=document.getElementById('gallery-view-data');
   if(catalog){
     const categories=JSON.parse(catalog.textContent), selected=categories.find(item=>item.id===image.closest('figure')?.dataset.categoryId);
     const parent=categories.find(item=>item.id===selected?.parentId);
     const links=document.createElement('div');links.className='image-preview-events';
     const seen=new Set();
     for(const event of [...(selected?.eventLinks||[]),...(parent?.eventLinks||[])]){
       if(seen.has(event.href)||!/^\.\.\/calendar\/\?event=[\w-]+$/.test(event.href))continue;
       seen.add(event.href);
       const link=document.createElement('a');link.href=event.href;link.textContent='View event: '+event.name;links.append(link);
     }
     if(links.childElementCount)details.append(links);
   }
   dialog.append(details);dialog.setAttribute('aria-describedby',details.id);
 }
 document.body.append(dialog);dialog.addEventListener('close',()=>{dialog.remove();image.focus();});dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});dialog.showModal();};image.addEventListener('click',open);image.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
}

// Keep the return-to-top control within reach on long pages.
const footerTopLinks = [...document.querySelectorAll('footer .wp-block-button a')]
  .filter(link => link.textContent.trim() === '↑ Top ↑');
if (footerTopLinks.length) {
  for (const link of footerTopLinks) {
    const wrapper = link.closest('.wp-block-buttons');
    if (wrapper?.querySelectorAll('a, button').length === 1) wrapper.remove();
    else link.closest('.wp-block-button').remove();
  }
  const backToTop = document.createElement('button');
  backToTop.type = 'button';
  backToTop.className = 'back-to-top';
  backToTop.textContent = '↑';
  backToTop.setAttribute('aria-label', 'Back to top');
  backToTop.inert = true;
  backToTop.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  });
  document.body.append(backToTop);
  const updateBackToTop = () => {
    const visible = window.scrollY >= 240;
    backToTop.classList.toggle('is-visible', visible);
    backToTop.inert = !visible;
  };
  window.addEventListener('scroll', updateBackToTop, { passive: true });
  updateBackToTop();
}

// Follow section links after tabs, accordions and page assets are ready.
const scrollToPageAnchor = (hash, behavior = 'smooth') => {
  let id;
  try { id = decodeURIComponent(hash.slice(1)); } catch { return false; }
  const target = document.getElementById(id) || [...document.getElementsByName(id)][0];
  if (!target) return false;
  const ancestors = [];
  for (let parent = target; parent; parent = parent.parentElement) ancestors.unshift(parent);
  for (const parent of ancestors) {
    if (parent.matches('.wp-block-tab-panel[hidden]')) {
      document.getElementById(parent.getAttribute('aria-labelledby'))?.click();
    }
    if (parent.matches('.wp-block-accordion-panel[hidden]')) {
      parent.closest('.wp-block-accordion-item')?.querySelector('.wp-block-accordion-heading__toggle')?.click();
    }
  }
  target.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : behavior });
  return true;
};
document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[href]');
  if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self') || link.getAttribute('role') === 'tab') return;
  const url = new URL(link.href, location.href);
  if (!url.hash || url.origin !== location.origin || url.pathname !== location.pathname || url.search !== location.search) return;
  if (!scrollToPageAnchor(url.hash)) return;
  event.preventDefault();
  if (location.hash !== url.hash) history.pushState(null, '', url.hash);
});
const scrollToCurrentAnchor = () => { if (location.hash) scrollToPageAnchor(location.hash, 'instant'); };
window.addEventListener('hashchange', scrollToCurrentAnchor);
if (document.readyState === 'complete') scrollToCurrentAnchor();
else window.addEventListener('load', scrollToCurrentAnchor, { once: true });
