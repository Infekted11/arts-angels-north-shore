(() => {
  const list = document.getElementById('volunteer-list');
  if (!list) return;
  const status = document.getElementById('volunteer-status');
  const retry = document.getElementById('volunteer-retry-wrap');
  const format = (date, options) => new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', ...options}).format(date);
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };
  const subscription = window.artsCalendarFeed.subscribe((data, saved) => {
    const now = new Date();
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now).map(p => [p.type, p.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    const events = data.events.filter(event => event.volunteer && (event.allDay
      ? (event.end || event.start) > today || event.start === today
      : new Date(event.end || event.start) > now))
      .sort((a, b) => a.start.slice(0, 10).localeCompare(b.start.slice(0, 10)) || Number(b.allDay) - Number(a.allDay) || new Date(a.start) - new Date(b.start));
    list.replaceChildren();
    for (const event of events) {
      const article = document.createElement('article');
      article.className = 'volunteer-opportunity';
      article.append(make('h2', 'wp-block-heading', event.title));
      const start = new Date(event.allDay ? event.start + 'T12:00:00Z' : event.start);
      let when = format(start, {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'});
      if (event.allDay) {
        if (event.end) {
          const last = new Date(event.end + 'T12:00:00Z');
          last.setUTCDate(last.getUTCDate() - 1);
          if (last > start) when += ' – ' + format(last, {month: 'long', day: 'numeric', year: 'numeric'});
        }
        when += ' · All day';
      } else {
        when += ' · ' + format(start, {hour: 'numeric', minute: '2-digit'});
        if (event.end && event.end !== event.start) {
          const end = new Date(event.end);
          when += ' – ' + (event.end.slice(0, 10) !== event.start.slice(0, 10) ? format(end, {month: 'long', day: 'numeric'}) + ', ' : '') + format(end, {hour: 'numeric', minute: '2-digit'});
        }
        when += ' Eastern';
      }
      article.append(make('p', 'volunteer-date', when));
      if (event.location) article.append(make('p', 'volunteer-location', event.location));
      if (event.description) {
        const description = make('p', 'volunteer-description', '');
        // Keep calendar text safe while making signup URLs usable.
        for (const part of event.description.split(/(https?:\/\/[^\s<>]+)/g)) {
          if (/^https?:\/\//.test(part)) {
            const link = make('a', '', part);
            link.href = part;
            link.rel = 'noopener';
            link.target = '_blank';
            description.append(link);
          } else description.append(document.createTextNode(part));
        }
        article.append(description);
      }
      if (typeof event.url === 'string' && event.url.startsWith('https://calendar.google.com/')) {
        const link = make('a', 'volunteer-calendar-link', 'View in Google Calendar ↗');
        link.href = event.url;
        link.target = '_blank';
        link.rel = 'noopener';
        article.append(link);
      }
      list.append(article);
    }
    if (!events.length) list.append(make('p', 'volunteer-empty', 'No upcoming volunteer opportunities. Please check back soon.'));
    status.textContent = saved ? 'Showing saved opportunities. Live calendar updates are delayed.' : '';
    status.hidden = !saved;
    retry.hidden = !saved;
  }, (error, hasData) => {
    status.textContent = hasData ? 'Showing saved opportunities. Live calendar updates are delayed.' : 'Volunteer opportunities could not be loaded. Please try again.';
    status.hidden = false;
    retry.hidden = false;
  });
  document.getElementById('volunteer-retry').addEventListener('click', () => subscription.refresh());
})();
