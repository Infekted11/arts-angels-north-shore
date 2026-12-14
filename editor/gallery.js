import {validateGalleryCategories, galleryCategoryLabel, galleryEventKey, promoteGalleryUploads, orderedGalleryCategories} from '../public/gallery-model.js';
import {encrypt, decrypt, toBase64, fromBase64} from '../public/editor-crypto.js';
import {GALLERY_ACCEPT, prepareGalleryImage} from './gallery-image.js';

import {GALLERY_PHOTO_BYTES,GALLERY_BATCH_BYTES,GALLERY_BATCH_COUNT,GALLERY_PART_BYTES,GALLERY_MEDIA_PATH} from './gallery-limits.js';

export const GALLERY_PATH = 'public/gallery/photos.json';
export const GALLERY_DRAFT = 'gallery/draft.json';
const context = 'aans:gallery:v1';
const encode = value => toBase64(new TextEncoder().encode(JSON.stringify(value)));
const imageData = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const localImage = /^\/(?:assets\/[A-Za-z0-9_-]+|uploads\/gallery\/[a-f0-9-]{36})\.(?:png|jpe?g|gif|webp)$/;

export function validateGallery(value, draft = false) {
  if (value?.version !== 1 || !Array.isArray(value.photos) || value.photos.length > 200) throw new Error('Invalid gallery.');
  const categories = validateGalleryCategories(value.categories);
  const categoryIds = new Set(categories.map(category => category.id));
  const ids = new Set();
  let pending = 0, bytes = 0;
  for (const photo of value.photos) {
    if (!photo || !/^[A-Za-z0-9_-]{1,80}$/.test(photo.id) || ids.has(photo.id) || typeof photo.alt !== 'string' || !photo.alt.trim() || photo.alt.length > 500 || typeof photo.src !== 'string') throw new Error('Each photo needs a unique identity and a description of 500 characters or fewer.');
    ids.add(photo.id);
    if (photo.categoryId !== undefined && !categoryIds.has(photo.categoryId)) throw new Error('Move photos out of a category before deleting it.');
    if (localImage.test(photo.src)) continue;
    if (draft && /^draft-image:[a-f0-9-]{36}$/.test(photo.src)) {
      const upload = photo.upload;
      if (!upload || photo.src !== 'draft-image:'+upload.id || !['image/png','image/jpeg','image/gif','image/webp'].includes(upload.type) || !Number.isSafeInteger(upload.size) || upload.size < 1 || upload.size > GALLERY_PHOTO_BYTES || !Array.isArray(upload.parts) || upload.parts.length && upload.parts.length !== Math.ceil(upload.size/GALLERY_PART_BYTES)) throw new Error('Invalid draft photo.');
      upload.parts.forEach((part,index) => { if (!part || part.path !== `gallery/media/${upload.id}/${index}.json` || !GALLERY_MEDIA_PATH.test(part.path) || !/^[a-f0-9]{40}$/.test(part.sha)) throw new Error('Invalid draft image part.'); });
      pending++; bytes += upload.size; continue;
    }
    const match = draft && photo.src.match(imageData);
    if (!match) throw new Error('Choose a PNG, JPEG, GIF or WebP photo.');
    const size = atob(match[2]).length;
    if (size > GALLERY_PHOTO_BYTES) throw new Error('Each photo must be 20 MB or smaller.');
    pending++; bytes += size;
  }
  if (pending > GALLERY_BATCH_COUNT || bytes > GALLERY_BATCH_BYTES) throw new Error('Publish the current uploads before adding more. Each batch can contain up to 50 new photos totaling 200 MB.');
  return {...value, categories};
}

export function addGalleryCategory(value, name, parentId) {
  const next = {...value, categories: [...(value.categories ?? []), {id: crypto.randomUUID(), name: name.trim(), ...(parentId ? {parentId} : {})}]};
  return validateGallery(next, true);
}

export function deleteGalleryCategory(value, id) {
  if (value.categories?.some(category => category.parentId === id)) throw new Error('Remove every subcategory before deleting its parent category.');
  if (value.photos.some(photo => photo.categoryId === id)) throw new Error('Move or remove every photo in this category before deleting it.');
  return validateGallery({...value, categories: (value.categories ?? []).filter(category => category.id !== id)}, true);
}

export class GitHubGallery {
  constructor(backend) { this.backend = backend; this.expected = null; this.blobs = new Map(); this.urls = new Map(); this.stagedImages = new Map(); this.onProgress = () => {}; }
  async open() {
    const {files} = await this.backend.snapshot();
    this.expected = {[GALLERY_PATH]: files.get(GALLERY_PATH) || null, [GALLERY_DRAFT]: files.get(GALLERY_DRAFT) || null};
    const live = this.expected[GALLERY_PATH] ? validateGallery(await this.backend.readBlob(this.expected[GALLERY_PATH])) : {version: 1, photos: [], categories: []};
    this.value = this.expected[GALLERY_DRAFT] ? validateGallery(await decrypt(await this.backend.readBlob(this.expected[GALLERY_DRAFT]), this.backend.key, context), true) : live;
    return structuredClone(this.value);
  }
  addFile(file) {
    const id = crypto.randomUUID(); this.blobs.set(id, file);
    return {id, src: 'draft-image:'+id, alt: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0,500) || 'Gallery photo', upload: {id, type:file.type, size:file.size, parts:[]}};
  }
  async file(photo) {
    const upload = photo.upload;
    if (this.blobs.has(upload.id)) return this.blobs.get(upload.id);
    const pieces = [];
    for (let index=0; index<upload.parts.length; index++) {
      const envelope = await this.backend.readBlob(upload.parts[index].sha);
      const {data} = await decrypt(envelope, this.backend.key, `${context}:${upload.id}:${index}`);
      pieces.push(fromBase64(data));
    }
    const blob = new Blob(pieces, {type: upload.type});
    if (blob.size !== upload.size) throw new Error('This saved photo is incomplete. Reopen the gallery and try again.');
    this.blobs.set(upload.id, blob); return blob;
  }
  async preview(photo, base) {
    if (!photo.src.startsWith('draft-image:')) return photo.src.startsWith('/') ? new URL(photo.src.slice(1),base).href : photo.src;
    if (!this.urls.has(photo.upload.id)) this.urls.set(photo.upload.id, URL.createObjectURL(await this.file(photo)));
    return this.urls.get(photo.upload.id);
  }
  async save(value) {
    if (!this.expected) throw new Error('Reopen the gallery before saving.');
    const next = structuredClone(validateGallery(promoteGalleryUploads(value, this.value), true)), staged = [];
    for (let photoIndex=0; photoIndex<next.photos.length; photoIndex++) {
      const photo=next.photos[photoIndex], legacy=photo.src.match(imageData);
      if (legacy) {
        const id=crypto.randomUUID(), file=new Blob([fromBase64(legacy[2])], {type:'image/'+legacy[1]});
        this.blobs.set(id,file); photo.src='draft-image:'+id; photo.upload={id,type:file.type,size:file.size,parts:[]};
      }
      if (!photo.upload || photo.upload.parts.length) continue;
      const upload=photo.upload, file=await this.file(photo);
      for (let offset=0,index=0; offset<file.size; offset+=GALLERY_PART_BYTES,index++) {
        this.onProgress(`Saving photo ${photoIndex+1} of ${next.photos.length}…`);
        const data=toBase64(new Uint8Array(await file.slice(offset,offset+GALLERY_PART_BYTES).arrayBuffer()));
        const envelope=await encrypt({data},this.backend.key,`${context}:${upload.id}:${index}`);
        const item=await this.backend.stageGalleryBlob(`gallery/media/${upload.id}/${index}.json`,JSON.stringify(envelope));
        staged.push(item); upload.parts.push({path:item.path,sha:item.sha});
      }
    }
    const result = await this.backend.commit('Save encrypted gallery draft', [...staged,{path: GALLERY_DRAFT, content: encode(await encrypt(next, this.backend.key, context))}], {...this.expected});
    this.expected[GALLERY_DRAFT] = result.files.get(GALLERY_DRAFT);
    this.value = next; return structuredClone(next);
  }
  async publish() {
    if (!this.expected?.[GALLERY_DRAFT]) throw new Error('Save the gallery draft before publishing.');
    if (this.value.photos.some(photo=>photo.src.startsWith('data:'))) await this.save(this.value);
    const value = structuredClone(validateGallery(this.value, true)), uploads = [];
    for (let index=0;index<value.photos.length;index++) {
      const photo=value.photos[index];
      if (!photo.upload) continue;
      this.onProgress(`Publishing photo ${index+1} of ${value.photos.length}…`);
      const upload=photo.upload, file=await this.file(photo);
      if (!this.stagedImages.has(upload.id)) {
        const ext={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp'}[upload.type];
        const path=`public/uploads/gallery/${upload.id}.${ext}`;
        this.stagedImages.set(upload.id,await this.backend.stageGalleryBlob(path,toBase64(new Uint8Array(await file.arrayBuffer()))));
      }
      const staged=this.stagedImages.get(upload.id); uploads.push(staged);
      photo.src='/'+staged.path.slice(7); delete photo.upload;
    }
    const result = await this.backend.commit('Publish gallery', [...uploads, {path: GALLERY_PATH, content: encode(value)}, {path: GALLERY_DRAFT, content: encode(await encrypt(value, this.backend.key, context))}], {...this.expected});
    this.expected = {[GALLERY_PATH]: result.files.get(GALLERY_PATH), [GALLERY_DRAFT]: result.files.get(GALLERY_DRAFT)};
    this.value = value;
    return structuredClone(value);
  }
}

export function mountGalleryEditor({backend, base, task, message, onBack}) {
  const store = new GitHubGallery(backend);
  const section = document.createElement('section');
  section.id = 'gallery-workspace'; section.hidden = true;
  section.setAttribute('aria-label', 'Edit gallery');
  section.innerHTML = `<div class="workspace-heading"><button type="button" id="gallery-back">← All news</button><span id="gallery-state"></span></div>
    <h1>Gallery</h1><p>Upload photos and add a short description for each image.</p>
    <div class="gallery-editor-tabs" role="tablist" aria-label="Gallery editing">
      <button type="button" id="gallery-photos-tab" role="tab" aria-controls="gallery-photo-panel" aria-selected="true">Photos</button>
      <button type="button" id="gallery-categories-tab" role="tab" aria-controls="gallery-category-panel" aria-selected="false" tabindex="-1">Categories</button>
    </div>
    <div id="gallery-category-panel" role="tabpanel" aria-labelledby="gallery-categories-tab" hidden>
    <section class="gallery-category-editor" aria-labelledby="gallery-categories-heading"><h2 id="gallery-categories-heading">Categories</h2>
    <p class="draft-note">Adding photos brings that category to the top without moving its children. Create optional subcategories and link photos to specific calendar events. A category must be empty before you can delete it.</p>
    <div class="gallery-category-create"><label for="gallery-category-name">New category</label><input id="gallery-category-name" maxlength="80" placeholder="Category name"><label for="gallery-category-parent">Inside</label><select id="gallery-category-parent"><option value="">Top level</option></select><button type="button" id="gallery-category-add">Add category</button></div>
    <ul id="gallery-categories"></ul></section></div>
    <div id="gallery-photo-panel" role="tabpanel" aria-labelledby="gallery-photos-tab">
    <button type="button" id="gallery-upload">Upload photos</button><input type="file" id="gallery-files" accept="${GALLERY_ACCEPT}" multiple hidden>
    <p class="draft-note">PNG, JPEG, GIF, WebP, HEIC or HEIF. HEIC and HEIF photos convert to JPEG automatically. Up to 20 MB per photo and 200 MB per batch (50 new photos).</p>
    <div id="gallery-photos" class="gallery-editor-grid"></div>
    </div><div class="post-actions"><button type="button" id="gallery-preview">Preview draft</button><button type="button" id="gallery-save">Save gallery draft</button><button type="button" id="gallery-publish" class="primary">Publish gallery</button></div>
    <p class="draft-note">Changes stay encrypted in drafts until you publish. The gallery updates after deployment finishes.</p>`;
  document.querySelector('#message').before(section);
  const launch = document.createElement('button');
  launch.type = 'button'; launch.id = 'manage-gallery'; launch.textContent = 'Gallery';
  document.querySelector('.library-heading').append(launch);
  const $ = selector => section.querySelector(selector);
  store.onProgress = message;
  let value = null, dirty = false, calendarEvents = [], calendarReady = false, calendarSubscription;
  const calendarStatus = document.createElement('p');
  calendarStatus.className = 'draft-note'; calendarStatus.setAttribute('role','status');
  $('#gallery-categories').before(calendarStatus);
  async function loadCalendar() {
    if (section.dataset.subscribed) {calendarSubscription?.refresh(); return;}
    calendarStatus.textContent = 'Loading calendar events…';
    // Subscribe to the same public feed used by the calendar; never write events.
    if (!window.artsCalendarFeed) {
      await new Promise((resolve,reject) => {
        const script = document.createElement('script'); script.src = new URL('calendar-feed.js',base).href;
        script.onload = resolve; script.onerror = () => reject(new Error('Calendar events could not be loaded.')); document.head.append(script);
      });
    }
    if (section.dataset.subscribed) return;
    section.dataset.subscribed = 'true';
    calendarSubscription = window.artsCalendarFeed.subscribe((data, saved) => {
      calendarEvents = data.events.filter(event => galleryEventKey(event)); calendarReady = true;
      calendarStatus.textContent = (saved ? 'Showing saved events. ' : '')+'Search by event title or date. Select each performance separately.';
      if (value && !document.activeElement?.closest('.gallery-category-row')) renderCategories();
    }, (error, hasData) => {
      calendarStatus.textContent = hasData ? 'Showing saved events. Live updates are delayed.' : 'Calendar events are unavailable. Existing links are preserved; reopen the editor to retry.';
    });
  }
  const tabs = [$('#gallery-photos-tab'), $('#gallery-categories-tab')];
  function selectTab(index, focus = false) {
    if (index === 0 && value) render();
    tabs.forEach((tab,i) => {tab.setAttribute('aria-selected', String(i===index)); tab.tabIndex=i===index?0:-1;});
    $('#gallery-photo-panel').hidden = index !== 0;
    $('#gallery-category-panel').hidden = index !== 1;
    if (focus) tabs[index].focus();
  }
  tabs.forEach((tab,index) => {
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      let next;
      if (event.key==='ArrowRight'||event.key==='ArrowLeft') next=1-index;
      else if(event.key==='Home') next=0;
      else if(event.key==='End') next=1;
      else return;
      event.preventDefault(); selectTab(next,true);
    });
  });
  const edited = () => { dirty = true; $('#gallery-state').textContent = 'Unsaved changes'; };
  function renderCategories() {
    const parentSelect = $('#gallery-category-parent'), previous = parentSelect.value;
    parentSelect.replaceChildren(new Option('Top level',''));
    for (const category of value.categories.filter(item=>!item.parentId)) parentSelect.append(new Option(category.name,category.id));
    parentSelect.value = previous;
    $('#gallery-categories').replaceChildren();
    const ordered = value.categories.filter(item=>!item.parentId).flatMap(parent=>[parent,...value.categories.filter(item=>item.parentId===parent.id)]);
    for (const category of ordered) {
      const row = document.createElement('li'); row.className='gallery-category-row'; row.dataset.categoryId=category.id;
      if (category.parentId) row.classList.add('gallery-subcategory-row');
      const count = value.photos.filter(photo => photo.categoryId === category.id).length;
      const label = document.createElement('label'); label.textContent = `${category.parentId?'Subcategory':'Category'} · ${count} photo${count === 1 ? '' : 's'}`;
      const name = document.createElement('input'); name.value=category.name; name.maxLength=80; name.required=true;
      name.setAttribute('aria-label',`Rename ${galleryCategoryLabel(value.categories,category)}`);
      name.addEventListener('input',()=>{category.name=name.value; edited();});
      // Don't rebuild on typing: preserve focus and cursor position.
      name.addEventListener('change',()=>{try {validateGallery(value,true);} catch(error){message(error.message);}});
      label.append(name);
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Delete';
      remove.setAttribute('aria-label', `Delete category: ${category.name}`);
      const locked=count>0||value.categories.some(child=>child.parentId===category.id);
      remove.disabled = locked; remove.dataset.locked = String(locked);
      if (locked) remove.title = 'Move or remove every photo and subcategory first.';
      remove.addEventListener('click', () => {
        try { value = deleteGalleryCategory(value, category.id); edited(); render(); $('#gallery-category-name').focus(); }
        catch (error) { message(error.message); }
      });
      const links = document.createElement('div'); links.className='gallery-event-picker';
      const searchLabel=document.createElement('label'); searchLabel.textContent='Link calendar events (optional)';
      const search=document.createElement('input'); search.type='search'; search.placeholder='Search event title or date';
      search.setAttribute('aria-label',`Search events for ${galleryCategoryLabel(value.categories,category)}`); searchLabel.append(search);
      const chosen=document.createElement('ul'), results=document.createElement('div'); results.className='gallery-event-results';
      function eventLabel(event) {return event.title+' · '+window.artsCalendarFeed.when(event);}
      function renderChoices() {
        chosen.replaceChildren(); results.replaceChildren();
        for (const key of category.eventKeys||[]) {
          const event=calendarEvents.find(item=>galleryEventKey(item)===key);
          const item=document.createElement('li'), text=document.createElement('span');
          text.textContent=event ? eventLabel(event) : 'Linked event (outside the available calendar)';
          const unlink=document.createElement('button'); unlink.type='button'; unlink.textContent='Remove link';
          unlink.setAttribute('aria-label','Remove link: '+text.textContent);
          unlink.addEventListener('click',()=>{category.eventKeys=category.eventKeys.filter(item=>item!==key); edited(); renderChoices(); search.focus();});
          item.append(text,unlink); chosen.append(item);
        }
        const query=search.value.trim().toLowerCase();
        if (!query) return;
        const matches=calendarEvents.filter(event=>!(category.eventKeys||[]).includes(galleryEventKey(event)) && (eventLabel(event)+' '+event.start).toLowerCase().includes(query));
        for (const event of matches.slice(0,30)) {
          const button=document.createElement('button'); button.type='button'; button.textContent=eventLabel(event);
          button.addEventListener('click',()=>{category.eventKeys=[...(category.eventKeys||[]),galleryEventKey(event)]; search.value=''; edited(); renderChoices(); search.focus();});
          results.append(button);
        }
        if (!matches.length) results.textContent=calendarReady?'No matching events.':'Calendar events are loading or unavailable.';
        else if(matches.length>30) results.append(document.createTextNode('Showing 30 events. Refine your search for more.'));
      }
      search.addEventListener('input',renderChoices); links.append(searchLabel,chosen,results); renderChoices();
      row.append(label, remove, links); $('#gallery-categories').append(row);
    }
  }
  function render() {
    renderCategories();
    $('#gallery-photos').replaceChildren();
    for (const photo of value.photos) {
      const card = document.createElement('div'); card.className = 'gallery-photo-card';
      const img = document.createElement('img'); img.alt = photo.alt;
      store.preview(photo,base).then(src=>{img.src=src;}).catch(error=>message(error.message));
      const label = document.createElement('label'); label.htmlFor = `gallery-alt-${photo.id}`; label.textContent = 'Photo description';
      const alt = document.createElement('input'); alt.id = label.htmlFor; alt.value = photo.alt; alt.maxLength = 500; alt.required = true;
      alt.addEventListener('input', () => { photo.alt = alt.value; img.alt = alt.value; edited(); });
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove photo'; remove.setAttribute('aria-label', `Remove photo: ${photo.alt}`);
      remove.addEventListener('click', () => { value.photos = value.photos.filter(p => p.id !== photo.id); edited(); render(); $('#gallery-upload').focus(); });
      const categoryLabel = document.createElement('label'); categoryLabel.htmlFor = `gallery-category-${photo.id}`; categoryLabel.textContent = 'Category';
      const categorySelect = document.createElement('select'); categorySelect.id = categoryLabel.htmlFor;
      for (const category of [{id: '', name: 'Uncategorized'}, ...(value.categories ?? [])]) {
        const option = document.createElement('option'); option.value = category.id; option.textContent = category.id ? galleryCategoryLabel(value.categories,category) : category.name; categorySelect.append(option);
      }
      categorySelect.value = photo.categoryId ?? '';
      categorySelect.addEventListener('change', () => { if (categorySelect.value) photo.categoryId = categorySelect.value; else delete photo.categoryId; edited(); renderCategories(); });
      card.append(img, label, alt, categoryLabel, categorySelect, remove); $('#gallery-photos').append(card);
    }
    if (!value.photos.length) $('#gallery-photos').textContent = 'No photos yet. Upload photos to start your gallery.';
  }
  async function save() {
    validateGallery(value,true);
    value = await store.save(value); render(); dirty = false; $('#gallery-state').textContent = 'Saved in drafts'; message('Gallery draft saved.');
  }
  async function show() {
    value = await store.open(); dirty = false; render();
    document.querySelector('#library').hidden = true;
    document.querySelector('#workspace').hidden = true;
    section.hidden = false; loadCalendar().catch(error=>{calendarStatus.textContent=error.message;}); $('#gallery-state').textContent = 'Changes stay private until published'; tabs.find(tab=>tab.getAttribute('aria-selected')==='true').focus();
  }
  launch.addEventListener('click', () => task(show));
  $('#gallery-back').addEventListener('click', () => task(async () => { if (dirty) await save(); await onBack(); document.querySelector('[data-editor-tab="news"]')?.focus(); }));
  $('#gallery-upload').addEventListener('click', () => $('#gallery-files').click());
  function addCategory() {
    try { value = addGalleryCategory(value, $('#gallery-category-name').value, $('#gallery-category-parent').value); $('#gallery-category-name').value = ''; edited(); render(); $('#gallery-category-name').focus(); }
    catch (error) { message(error.message); }
  }
  $('#gallery-category-add').addEventListener('click', addCategory);
  $('#gallery-category-name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addCategory(); } });
  $('#gallery-files').addEventListener('change', () => task(async () => {
    const input = $('#gallery-files'), files = [...input.files]; input.value = '';
    if(files.length>GALLERY_BATCH_COUNT||files.reduce((sum,file)=>sum+file.size,0)>GALLERY_BATCH_BYTES)throw new Error('Select up to 50 photos totaling 200 MB per batch.');
    const additions = [];
    for (const source of files) {
      const file = await prepareGalleryImage(source, name => message(`Converting ${name}…`));
      additions.push(store.addFile(file));
    }
    if (!additions.length) return;
    const next = {...value, photos: [...value.photos, ...additions]}; validateGallery(next, true);
    value = next; edited(); render(); message('Photos added to this draft. Publish gallery when ready.');
  }));
  $('#gallery-preview').addEventListener('click', () => task(async () => {
    validateGallery(value,true);
    const dialog=document.createElement('dialog'); dialog.className='gallery-draft-preview'; dialog.setAttribute('aria-label','Private gallery draft preview');
    const close=document.createElement('button'); close.type='button'; close.textContent='Close preview'; close.addEventListener('click',()=>dialog.close());
    const note=document.createElement('p'); note.textContent='Private draft preview — visible only in this editor.';
    const select=document.createElement('select'); select.setAttribute('aria-label','Preview category'); select.append(new Option('All photos',''));
    for (const category of value.categories) select.append(new Option(galleryCategoryLabel(value.categories,category),category.id));
    const grid=document.createElement('div'); grid.className='gallery-editor-grid';
    async function preview() {
      const selected=select.value; grid.replaceChildren();
      const categoryOrder = orderedGalleryCategories(promoteGalleryUploads(value, store.value).categories).map(category=>category.id);
      const photos = [...value.photos].sort((a,b)=>(a.categoryId ? categoryOrder.indexOf(a.categoryId) : categoryOrder.length)-(b.categoryId ? categoryOrder.indexOf(b.categoryId) : categoryOrder.length));
      for(const photo of photos) {
        const category=value.categories.find(item=>item.id===photo.categoryId);
        if(selected&&category?.id!==selected&&category?.parentId!==selected)continue;
        const figure=document.createElement('figure'),img=document.createElement('img'),caption=document.createElement('figcaption');
        img.alt=photo.alt; img.loading='lazy'; caption.textContent=photo.alt+' · '+(category?galleryCategoryLabel(value.categories,category):'Uncategorized');
        figure.append(img,caption); grid.append(figure);
        store.preview(photo,base).then(src=>{img.src=src;}).catch(error=>message(error.message));
      }
      if(!grid.childElementCount)grid.textContent='No photos in this view yet.';
    }
    select.addEventListener('change',preview); dialog.append(close,note,select,grid); document.body.append(dialog);
    dialog.addEventListener('close',()=>{dialog.remove();$('#gallery-preview').focus();}); dialog.showModal(); preview();
  }));
  $('#gallery-save').addEventListener('click', () => task(save));
  $('#gallery-publish').addEventListener('click', () => task(async () => {
    if (!confirm('Publish these gallery changes?')) return;
    if (dirty || !store.expected?.[GALLERY_DRAFT]) await save();
    value = await store.publish(); render(); $('#gallery-state').textContent = 'Publication queued'; message('Gallery published to GitHub. The live site will update when deployment finishes.');
  }));
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  return {show, hide: () => { section.hidden = true; }, saveIfDirty: async () => { if (dirty) await save(); }};
}
