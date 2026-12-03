import {encrypt, decrypt, toBase64} from '../public/editor-crypto.js';

export const GALLERY_PATH = 'public/gallery/photos.json';
export const GALLERY_DRAFT = 'gallery/draft.json';
const context = 'aans:gallery:v1';
const encode = value => toBase64(new TextEncoder().encode(JSON.stringify(value)));
const imageData = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const localImage = /^\/(?:assets\/[A-Za-z0-9_-]+|uploads\/gallery\/[a-f0-9-]{36})\.(?:png|jpe?g|gif|webp)$/;

export function validateGallery(value, draft = false) {
  if (value?.version !== 1 || !Array.isArray(value.photos) || value.photos.length > 200) throw new Error('Invalid gallery.');
  const categories = value.categories ?? [];
  if (!Array.isArray(categories) || categories.length > 100) throw new Error('Use up to 100 gallery categories.');
  const categoryIds = new Set(), names = new Set();
  for (const category of categories) {
    if (!category || typeof category.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(category.id) || categoryIds.has(category.id) || typeof category.name !== 'string' || !category.name.trim() || category.name.length > 80 || names.has(category.name.trim().toLowerCase())) throw new Error('Each category needs a unique name of 80 characters or fewer.');
    categoryIds.add(category.id); names.add(category.name.trim().toLowerCase());
  }
  const ids = new Set();
  let pending = 0, bytes = 0;
  for (const photo of value.photos) {
    if (!photo || !/^[A-Za-z0-9_-]{1,80}$/.test(photo.id) || ids.has(photo.id) || typeof photo.alt !== 'string' || !photo.alt.trim() || photo.alt.length > 500 || typeof photo.src !== 'string') throw new Error('Each photo needs a unique identity and a description of 500 characters or fewer.');
    ids.add(photo.id);
    if (photo.categoryId !== undefined && !categoryIds.has(photo.categoryId)) throw new Error('Move photos out of a category before deleting it.');
    if (localImage.test(photo.src)) continue;
    const match = draft && photo.src.match(imageData);
    if (!match) throw new Error('Choose a PNG, JPEG, GIF or WebP photo.');
    const size = atob(match[2]).length;
    if (size > 3 * 1024 * 1024) throw new Error('Each photo must be under 3 MB.');
    pending++; bytes += size;
  }
  if (pending > 20 || bytes > 6 * 1024 * 1024) throw new Error('Publish the current uploads before adding more. Each batch can contain up to 20 new photos totaling 6 MB.');
  return {...value, categories};
}

export function addGalleryCategory(value, name) {
  const next = {...value, categories: [...(value.categories ?? []), {id: crypto.randomUUID(), name: name.trim()}]};
  return validateGallery(next, true);
}

export function deleteGalleryCategory(value, id) {
  if (value.photos.some(photo => photo.categoryId === id)) throw new Error('Move or remove every photo in this category before deleting it.');
  return validateGallery({...value, categories: (value.categories ?? []).filter(category => category.id !== id)}, true);
}

export class GitHubGallery {
  constructor(backend) { this.backend = backend; this.expected = null; }
  async open() {
    const {files} = await this.backend.snapshot();
    this.expected = {[GALLERY_PATH]: files.get(GALLERY_PATH) || null, [GALLERY_DRAFT]: files.get(GALLERY_DRAFT) || null};
    const live = this.expected[GALLERY_PATH] ? validateGallery(await this.backend.readBlob(this.expected[GALLERY_PATH])) : {version: 1, photos: []};
    this.value = this.expected[GALLERY_DRAFT] ? validateGallery(await decrypt(await this.backend.readBlob(this.expected[GALLERY_DRAFT]), this.backend.key, context), true) : live;
    return structuredClone(this.value);
  }
  async save(value) {
    if (!this.expected) throw new Error('Reopen the gallery before saving.');
    value = validateGallery(value, true);
    const result = await this.backend.commit('Save encrypted gallery draft', [{path: GALLERY_DRAFT, content: encode(await encrypt(value, this.backend.key, context))}], {...this.expected});
    this.expected[GALLERY_DRAFT] = result.files.get(GALLERY_DRAFT);
    this.value = structuredClone(value);
  }
  async publish() {
    if (!this.expected?.[GALLERY_DRAFT]) throw new Error('Save the gallery draft before publishing.');
    const value = structuredClone(validateGallery(this.value, true)), uploads = [];
    for (const photo of value.photos) {
      const match = photo.src.match(imageData);
      if (!match) continue;
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      photo.src = `/uploads/gallery/${crypto.randomUUID()}.${ext}`;
      uploads.push({path: 'public' + photo.src, content: match[2]});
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
  section.innerHTML = `<div class="workspace-heading"><button type="button" id="gallery-back">← All posts</button><span id="gallery-state"></span></div>
    <h1>Gallery</h1><p>Upload photos and add a short description for each image.</p>
    <section class="gallery-category-editor" aria-labelledby="gallery-categories-heading"><h2 id="gallery-categories-heading">Categories</h2>
    <p class="draft-note">Categories appear in the gallery in the order you create them. A category must be empty before you can delete it.</p>
    <div class="gallery-category-create"><label for="gallery-category-name">New category</label><input id="gallery-category-name" maxlength="80" placeholder="Category name"><button type="button" id="gallery-category-add">Add category</button></div>
    <ul id="gallery-categories"></ul></section>
    <button type="button" id="gallery-upload">Upload photos</button><input type="file" id="gallery-files" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
    <p class="draft-note">PNG, JPEG, GIF or WebP. Up to 3 MB per photo and 6 MB per upload batch.</p>
    <div id="gallery-photos" class="gallery-editor-grid"></div>
    <div class="post-actions"><button type="button" id="gallery-save">Save gallery draft</button><button type="button" id="gallery-publish" class="primary">Publish gallery</button></div>
    <p class="draft-note">Changes stay encrypted in drafts until you publish. The gallery updates after deployment finishes.</p>`;
  document.querySelector('#message').before(section);
  const launch = document.createElement('button');
  launch.type = 'button'; launch.id = 'manage-gallery'; launch.textContent = 'Gallery';
  document.querySelector('.library-heading').append(launch);
  const $ = selector => section.querySelector(selector);
  let value = null, dirty = false;
  const edited = () => { dirty = true; $('#gallery-state').textContent = 'Unsaved changes'; };
  function renderCategories() {
    $('#gallery-categories').replaceChildren();
    for (const category of value.categories ?? []) {
      const row = document.createElement('li');
      const count = value.photos.filter(photo => photo.categoryId === category.id).length;
      const label = document.createElement('span'); label.textContent = `${category.name} · ${count} photo${count === 1 ? '' : 's'}`;
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Delete category';
      remove.setAttribute('aria-label', `Delete category: ${category.name}`);
      remove.disabled = count > 0; remove.dataset.locked = String(count > 0);
      if (count) remove.title = 'Move or remove every photo in this category first.';
      remove.addEventListener('click', () => {
        try { value = deleteGalleryCategory(value, category.id); edited(); render(); $('#gallery-category-name').focus(); }
        catch (error) { message(error.message); }
      });
      row.append(label, remove); $('#gallery-categories').append(row);
    }
  }
  function render() {
    renderCategories();
    $('#gallery-photos').replaceChildren();
    for (const photo of value.photos) {
      const card = document.createElement('div'); card.className = 'gallery-photo-card';
      const img = document.createElement('img'); img.src = photo.src.startsWith('/') ? new URL(photo.src.slice(1), base).href : photo.src; img.alt = photo.alt;
      const label = document.createElement('label'); label.htmlFor = `gallery-alt-${photo.id}`; label.textContent = 'Photo description';
      const alt = document.createElement('input'); alt.id = label.htmlFor; alt.value = photo.alt; alt.maxLength = 500; alt.required = true;
      alt.addEventListener('input', () => { photo.alt = alt.value; img.alt = alt.value; edited(); });
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove photo'; remove.setAttribute('aria-label', `Remove photo: ${photo.alt}`);
      remove.addEventListener('click', () => { value.photos = value.photos.filter(p => p.id !== photo.id); edited(); render(); $('#gallery-upload').focus(); });
      const categoryLabel = document.createElement('label'); categoryLabel.htmlFor = `gallery-category-${photo.id}`; categoryLabel.textContent = 'Category';
      const categorySelect = document.createElement('select'); categorySelect.id = categoryLabel.htmlFor;
      for (const category of [{id: '', name: 'Uncategorized'}, ...(value.categories ?? [])]) {
        const option = document.createElement('option'); option.value = category.id; option.textContent = category.name; categorySelect.append(option);
      }
      categorySelect.value = photo.categoryId ?? '';
      categorySelect.addEventListener('change', () => { if (categorySelect.value) photo.categoryId = categorySelect.value; else delete photo.categoryId; edited(); renderCategories(); });
      card.append(img, label, alt, categoryLabel, categorySelect, remove); $('#gallery-photos').append(card);
    }
    if (!value.photos.length) $('#gallery-photos').textContent = 'No photos yet. Upload photos to start your gallery.';
  }
  async function save() {
    for (const input of section.querySelectorAll('input[required]')) if (!input.reportValidity()) throw new Error('Add a description for each photo.');
    await store.save(value); dirty = false; $('#gallery-state').textContent = 'Saved in drafts'; message('Gallery draft saved.');
  }
  launch.addEventListener('click', () => task(async () => {
    value = await store.open(); dirty = false; render();
    document.querySelector('#library').hidden = true;
    document.querySelector('#workspace').hidden = true;
    section.hidden = false; $('#gallery-state').textContent = 'Changes stay private until published'; $('#gallery-upload').focus();
  }));
  $('#gallery-back').addEventListener('click', () => task(async () => { if (dirty) await save(); await onBack(); launch.focus(); }));
  $('#gallery-upload').addEventListener('click', () => $('#gallery-files').click());
  function addCategory() {
    try { value = addGalleryCategory(value, $('#gallery-category-name').value); $('#gallery-category-name').value = ''; edited(); render(); $('#gallery-category-name').focus(); }
    catch (error) { message(error.message); }
  }
  $('#gallery-category-add').addEventListener('click', addCategory);
  $('#gallery-category-name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addCategory(); } });
  $('#gallery-files').addEventListener('change', () => task(async () => {
    const input = $('#gallery-files'), files = [...input.files]; input.value = '';
    const additions = [];
    for (const file of files) {
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) throw new Error('Choose PNG, JPEG, GIF or WebP photos under 3 MB each.');
      const src = `data:${file.type};base64,${toBase64(new Uint8Array(await file.arrayBuffer()))}`;
      const image = new Image(); image.src = src;
      try { await image.decode(); } catch { throw new Error(`${file.name} could not be opened as an image.`); }
      additions.push({id: crypto.randomUUID(), src, alt: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 500) || 'Gallery photo'});
    }
    if (!additions.length) return;
    const next = {...value, photos: [...value.photos, ...additions]}; validateGallery(next, true);
    value = next; edited(); render(); message('Photos added to this draft. Publish gallery when ready.');
  }));
  $('#gallery-save').addEventListener('click', () => task(save));
  $('#gallery-publish').addEventListener('click', () => task(async () => {
    if (!confirm('Publish these gallery changes?')) return;
    if (dirty || !store.expected?.[GALLERY_DRAFT]) await save();
    value = await store.publish(); render(); $('#gallery-state').textContent = 'Publication queued'; message('Gallery published to GitHub. The live site will update when deployment finishes.');
  }));
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  return {hide: () => { section.hidden = true; }, saveIfDirty: async () => { if (dirty) await save(); }};
}
