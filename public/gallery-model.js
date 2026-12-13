// Shared by the private editor and its publishing endpoint.
const identity = /^[A-Za-z0-9_-]{1,80}$/;
export function validateGalleryCategories(categories = []) {
  if (!Array.isArray(categories) || categories.length > 100) throw new Error('Use up to 100 gallery categories.');
  const ids = new Set(), names = new Set();
  for (const category of categories) {
    const name = typeof category?.name === 'string' ? category.name.trim().toLowerCase() : '';
    const scope = `${category?.parentId ?? ''}:${name}`;
    if (!category || typeof category.id !== 'string' || !identity.test(category.id) || ids.has(category.id) || !name || category.name.length > 80 || names.has(scope)) throw new Error('Each category needs a unique name of 80 characters or fewer within its parent.');
    if (category.parentId !== undefined && (typeof category.parentId !== 'string' || !identity.test(category.parentId))) throw new Error('Invalid parent category.');
    if (category.eventKeys !== undefined && (!Array.isArray(category.eventKeys) || category.eventKeys.length > 100 || new Set(category.eventKeys).size !== category.eventKeys.length || category.eventKeys.some(key => typeof key !== 'string' || !/^[\w-]{1,2048}$/.test(key)))) throw new Error('Invalid calendar event association.');
    ids.add(category.id); names.add(scope);
    if (category.photoAddedOrder !== undefined && (!Number.isSafeInteger(category.photoAddedOrder) || category.photoAddedOrder < 1)) throw new Error('Invalid category upload order.');
  }
  for (const category of categories) {
    if (category.parentId !== undefined) {
      const parent = categories.find(item => item.id === category.parentId);
      if (!parent || parent.parentId !== undefined || parent.id === category.id) throw new Error('Subcategories must belong to a top-level category. Only one level is supported.');
    }
  }
  return categories;
}

// Promote only categories receiving photos; preserve category creation records.
export function promoteGalleryUploads(value, previous) {
  const before = new Map((previous?.photos || []).map(photo => [photo.id, photo.categoryId]));
  const receiving = new Set(value.photos.filter(photo => photo.categoryId && (!before.has(photo.id) || before.get(photo.id) !== photo.categoryId)).map(photo => photo.categoryId));
  let order = Math.max(0, ...(value.categories || []).map(category => category.photoAddedOrder || 0));
  return {...value, categories: (value.categories || []).map(category => receiving.has(category.id) ? {...category, photoAddedOrder: ++order} : category)};
}

export function orderedGalleryCategories(categories) {
  const baseline = [...categories].reverse().filter(category => !category.parentId).flatMap(parent => [parent, ...[...categories].reverse().filter(child => child.parentId === parent.id)]);
  return baseline.sort((a, b) => (b.photoAddedOrder || 0) - (a.photoAddedOrder || 0));
}

export function galleryCategoryLabel(categories, category) {
  const parent = categories.find(item => item.id === category.parentId);
  return parent ? `${parent.name} > ${category.name}` : category.name;
}

// Google's occurrence key is already used by the site's exact-event share links.
// Unlike the feed's uid/start composite, it survives a moved recurring occurrence.
export function galleryEventKey(event) {
  try {
    const url = new URL(event.url), key = url.searchParams.get('eid');
    return url.origin === 'https://calendar.google.com' && /^\/calendar\/event\/?$/.test(url.pathname) && /^[\w-]{1,2048}$/.test(key || '') ? key : null;
  } catch { return null; }
}
