(() => {
  const scriptURL = new URL(document.currentScript.src);
  const calendarURL = ['localhost', '127.0.0.1', '[::1]'].includes(scriptURL.hostname)
    ? new URL('calendar/', scriptURL) : new URL('https://artsangelsns.org/calendar/');
  const galleryURL = new URL('gallery/links.json', scriptURL);
  let galleryCatalog;
  async function linkedGalleries(event, actions, version) {
    const key = eventKey(event);
    if (!key) return;
    try {
      if (!galleryCatalog) galleryCatalog = fetch(galleryURL, {cache:'no-store', signal:AbortSignal.timeout(10000)}).then(response => {
        if (!response.ok) throw new Error('Gallery unavailable');
        return response.json();
      }).catch(error => {galleryCatalog = null; throw error;});
      const catalog = await galleryCatalog;
      if (version !== shareVersion || !dialog.open) return;
      const matches = (catalog.destinations || []).filter(destination => destination.eventKeys?.includes(key));
      for (const destination of matches) {
        // Only permit local, generated gallery destinations.
        if (!/^gallery\/#gallery-category-[A-Za-z0-9_-]{1,80}$/.test(destination.href)) continue;
        const link = make('a', 'event-gallery-link', matches.length > 1 ? 'View photos: ' + destination.name : 'View photos');
        link.href = new URL(destination.href, scriptURL).href;
        actions.append(link);
      }
      actions.hidden = !actions.childElementCount;
    } catch { /* A missing gallery must never prevent opening event details. */ }
  }
  let dialog, title, fields, close, trigger, copy, copyStatus, manual, shareInput, currentURL, shareVersion = 0;
  function eventKey(event) {
    try {
      const url = new URL(event.url);
      const eid = url.searchParams.get('eid');
      // Google's public ID retains the original occurrence identity if it moves.
      return url.origin === 'https://calendar.google.com' && /^\/calendar\/event\/?$/.test(url.pathname) && /^[\w-]{1,2048}$/.test(eid || '') ? eid : null;
    } catch { return null; }
  }
  function shareURL(event) {
    const key = eventKey(event);
    if (!key) return null;
    const url = new URL(calendarURL);
    url.searchParams.set('event', key);
    return url.href;
  }
  const clean = value => typeof value === 'string' ? value.replace(/\[volunteer\]/gi, '').trim() : '';
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const icons = {
    date: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    time: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    location: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    description: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
    link: '<path d="m10 13 4-4M8 16l-1 1a3.5 3.5 0 0 1-5-5l5-5a3.5 3.5 0 0 1 5 0m0 10a3.5 3.5 0 0 0 5 0l5-5a3.5 3.5 0 0 0-5-5l-1 1"/>'
  };
  function safeURL(value) {
    try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; }
    catch { return null; }
  }
  function row(kind, label, value) {
    if (!value) return;
    const field = make('div', 'event-detail-row event-detail-' + kind);
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.7');
    // These paths are fixed local artwork, never calendar content.
    icon.innerHTML = icons[kind];
    const body = make('div', 'event-detail-value');
    body.append(make('span', 'screen-reader-text', label + ': '));
    if (kind === 'link') {
      const link = make('a', '', value);
      link.href = value;
      link.rel = 'noopener';
      link.target = '_blank';
      body.append(link);
    } else if (value.nodeType) body.append(value);
    else body.append(document.createTextNode(value));
    field.append(icon, body);
    fields.append(field);
  }
  function init() {
    dialog = make('dialog', 'event-details');
    dialog.id = 'event-details-dialog';
    dialog.setAttribute('aria-labelledby', 'event-details-title');
    close = make('button', 'event-details-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close event details');
    const header = make('div', 'event-details-header');
    title = make('h2', '', '');
    title.id = 'event-details-title';
    title.tabIndex = -1;
    header.append(title, close);
    fields = make('div', 'event-details-fields');
    const share = make('div', 'event-details-share');
    copy = make('button', 'event-share-copy', 'Copy event link');
    copy.type = 'button';
    copyStatus = make('p', 'event-share-status', '');
    copyStatus.setAttribute('role', 'status');
    copyStatus.setAttribute('aria-live', 'polite');
    manual = make('label', 'event-share-manual', 'Event link');
    manual.hidden = true;
    shareInput = make('input', 'event-share-url');
    shareInput.type = 'text';
    shareInput.readOnly = true;
    manual.append(shareInput);
    share.append(copy, copyStatus, manual);
    copy.addEventListener('click', async () => {
      const version = shareVersion, url = currentURL;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        if (version !== shareVersion || !dialog.open) return;
        manual.hidden = true;
        copyStatus.textContent = 'Event link copied.';
      } catch {
        if (version !== shareVersion || !dialog.open) return;
        copyStatus.textContent = 'Select and copy the event link below.';
        manual.hidden = false;
        shareInput.focus();
        shareInput.select();
      }
    });
    dialog.append(header, fields, share);
    document.body.append(dialog);
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => trigger?.focus());
    dialog.addEventListener('click', event => {
      const bounds = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const controls = [...dialog.querySelectorAll('button, a[href], input')].filter(element => !element.disabled && !element.closest('[hidden]'));
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === title)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    });
  }
  window.artsEventDetails = {
    eventKey, shareURL,
    isOpen: () => Boolean(dialog?.open),
    open(event, button) {
      if (!dialog) init();
      trigger = button;
      dialog.dataset.status = event.status || '';
      shareVersion++;
      currentURL = shareURL(event);
      copy.hidden = !currentURL;
      copyStatus.textContent = currentURL ? '' : 'A share link is unavailable for this event.';
      manual.hidden = true;
      shareInput.value = currentURL || '';
      title.textContent = clean(event.title);
      fields.replaceChildren();
      const {date, time} = window.artsCalendarFeed.dateTime(event);
      row('date', 'Date', date);
      row('time', 'Time', time);
      row('location', 'Location', clean(event.location));
      const description = make('div', '');
      const tokens = window.artsEventDescription.render(description, event);
      if (tokens.length) row('description', 'Description', description);
      if (!tokens.some(token => token.url === event.url)) row('link', 'Event link', safeURL(event.url));
      const actions = make('div', 'event-gallery-actions');
      actions.hidden = true;
      fields.append(actions);
      if (!dialog.open) dialog.showModal();
      linkedGalleries(event, actions, shareVersion);
      fields.scrollTop = 0;
      close.focus();
    }
  };
})();
