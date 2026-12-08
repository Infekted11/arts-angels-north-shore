(() => {
  const data = document.getElementById('gallery-view-data');
  if (!data) return;
  const categories = JSON.parse(data.textContent);
  const grid = document.querySelector('.gallery-collection');
  const navigation = document.querySelector('[data-gallery-navigation]');
  const current = navigation.querySelector('[data-gallery-current]');
  const status = navigation.querySelector('.gallery-view-status');
  const open = navigation.querySelector('.gallery-search-open');
  const uncategorized = {id:'uncategorized',name:'Uncategorized',uncategorized:true};
  const choices = [...categories].reverse();
  if (!categories.some(category => category.id === uncategorized.id) && grid.querySelector('figure[data-category-id=""]')) choices.push(uncategorized);
  const categoryLabel = category => {
    const parent = categories.find(item => item.id === category.parentId);
    return (parent ? parent.name + ' › ' : '') + category.name;
  };
  const destination = category => category ? '#gallery-category-' + category.id : './';
  let selected;
  function render() {
    const match = location.hash.match(/^#gallery-category-([A-Za-z0-9_-]{1,80})$/);
    selected = match && (categories.find(category => category.id === match[1]) || (match[1] === uncategorized.id ? uncategorized : null));
    const parent = selected?.parentId && categories.find(category => category.id === selected.parentId);
    current.replaceChildren();
    if (parent) {
      const back = document.createElement('a');
      back.href = destination(parent);
      back.textContent = parent.name;
      current.append(document.createTextNode(' › '), back);
    }
    if (selected) current.append(document.createTextNode(' › ' + selected.name));
    let count = 0;
    for (const figure of grid.querySelectorAll('figure')) {
      const category = categories.find(item => item.id === figure.dataset.categoryId);
      figure.hidden = Boolean(selected && (selected.uncategorized ? figure.dataset.categoryId !== '' : category?.id !== selected.id && category?.parentId !== selected.id));
      if (!figure.hidden) count++;
    }
    status.textContent = match && !selected ? 'This category is unavailable. Showing all photos.' : !count ? 'No photos in this view yet.' : '';
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'gallery-search';
  dialog.setAttribute('aria-labelledby', 'gallery-search-title');
  dialog.innerHTML = `<div class="gallery-search-heading"><h2 id="gallery-search-title">Search gallery</h2><button type="button" class="gallery-search-close" aria-label="Close gallery search">×</button></div><label for="gallery-search-input">Category or calendar event name</label><input id="gallery-search-input" type="search" placeholder="Search categories or events" autocomplete="off"><p class="gallery-search-status" role="status" aria-live="polite"></p><ul class="gallery-search-results"></ul>`;
  document.body.append(dialog);
  const input = dialog.querySelector('input');
  const results = dialog.querySelector('.gallery-search-results');
  const searchStatus = dialog.querySelector('.gallery-search-status');
  const close = dialog.querySelector('.gallery-search-close');
  function addResult(category, title, subtitle) {
    const item = document.createElement('li'), link = document.createElement('a');
    link.className = 'gallery-search-result';
    link.href = destination(category);
    link.append(document.createTextNode(title));
    if (subtitle) {const detail = document.createElement('small');detail.textContent = subtitle;link.append(detail);}
    if ((category?.id || null) === (selected?.id || null)) link.setAttribute('aria-current', 'page');
    link.addEventListener('click', () => dialog.close());
    item.append(link);results.append(item);
  }
  function search() {
    const words = input.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const matches = text => words.every(word => text.toLocaleLowerCase().includes(word));
    results.replaceChildren();
    if (matches('All photos')) addResult(null, 'All photos', 'Entire gallery');
    for (const category of choices) {
      const label = categoryLabel(category);
      if (matches(label)) addResult(category, label, category.parentId ? 'Subcategory' : 'Category');
      if (!words.length) continue;
      for (const event of category.eventLinks || []) {
        if (matches(event.name)) addResult(category, event.name, 'Photos in ' + label);
      }
    }
    const count = results.childElementCount;
    searchStatus.textContent = count ? `${count} result${count === 1 ? '' : 's'}` : 'No matching categories or events.';
  }
  open.addEventListener('click', () => {input.value = '';search();dialog.showModal();input.focus();});
  input.addEventListener('input', search);
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') {event.preventDefault();results.querySelector('a')?.focus();}
    if (event.key === 'Enter') {event.preventDefault();results.querySelector('a')?.click();}
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => open.focus());
  dialog.addEventListener('click', event => {
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
  });
  window.addEventListener('hashchange', render);
  render();
})();
