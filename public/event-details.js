(() => {
  let dialog, title, fields, close, trigger;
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
    dialog.append(header, fields);
    document.body.append(dialog);
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => trigger?.focus());
    dialog.addEventListener('click', event => {
      const bounds = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const controls = [...dialog.querySelectorAll('button, a[href]')];
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === title)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    });
  }
  window.artsEventDetails = {
    isOpen: () => Boolean(dialog?.open),
    open(event, button) {
      if (!dialog) init();
      trigger = button;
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
      if (!dialog.open) dialog.showModal();
      fields.scrollTop = 0;
      close.focus();
    }
  };
})();
