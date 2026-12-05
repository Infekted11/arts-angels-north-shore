(() => {
  const list = document.getElementById('volunteer-list');
  if (!list) return;
  const status = document.getElementById('volunteer-status');
  const retry = document.getElementById('volunteer-retry-wrap');
  let followedAnchor = false;
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };
  const subscription = window.artsCalendarFeed.subscribe((data, saved) => {
    const events = window.artsCalendarFeed.upcoming(data.events).filter(event => event.volunteer);
    list.replaceChildren();
    for (const event of events) {
      const article = document.createElement('article');
      article.className = 'volunteer-opportunity';
      article.id = window.artsCalendarFeed.eventAnchor(event);
      article.append(make('h2', 'wp-block-heading', event.title));
      article.append(make('p', 'volunteer-date', window.artsCalendarFeed.when(event)));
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
    // Listings arrive after navigation; follow the homepage link once they exist.
    if (!followedAnchor && window.location?.hash) {
      let target;
      try { target = document.getElementById(decodeURIComponent(window.location.hash.slice(1))); } catch {}
      if (target) { target.scrollIntoView(); followedAnchor = true; }
    }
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
