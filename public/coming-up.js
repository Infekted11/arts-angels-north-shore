(() => {
  const list = document.getElementById('coming-up-list');
  if (!list) return;
  const status = document.getElementById('coming-up-status');
  const toggle = document.querySelector('.coming-up-toggle');
  const content = document.getElementById('coming-up-content');
  const mobile = window.matchMedia('(max-width: 599px)');
  let mobileExpanded = false;
  const disclosure = () => {
    const expanded = !mobile.matches || mobileExpanded;
    toggle.disabled = !mobile.matches;
    toggle.setAttribute('aria-expanded', String(expanded));
    content.hidden = !expanded;
  };
  toggle.addEventListener('click', () => { mobileExpanded = !mobileExpanded; disclosure(); });
  mobile.addEventListener('change', disclosure);
  disclosure();
  const volunteerURL = new URL('volunteer-opportunities/', document.currentScript.src);
  const feed = window.artsCalendarFeed;
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  };
  feed.subscribe((data, saved) => {
    // Do not remove the focused modal trigger during a calendar refresh.
    if (window.artsEventDetails.isOpen()) return;
    const events = feed.upcoming(data.events).slice(0, 3);
    list.replaceChildren();
    for (const event of events) {
      const card = make('article', 'coming-up-card', '');
      card.dataset.status = event.status || '';
      card.append(make('h3', 'wp-block-heading', event.title));
      card.append(make('p', 'coming-up-date', feed.when(event)));
      if (event.location) card.append(make('p', 'coming-up-location', event.location));
      const descriptionLinks = make('div', 'coming-up-description-links', '');
      if (window.artsEventDescription.render(descriptionLinks, event, {linksOnly:true}).length) card.append(descriptionLinks);
      const action = make(event.volunteer ? 'a' : 'button', 'coming-up-action', event.volunteer ? 'Volunteer' : 'See details');
      // A tagged event has an existing volunteer listing; never guess a signup URL.
      if (event.volunteer) {
        const url = new URL(volunteerURL);
        url.hash = encodeURIComponent(feed.eventAnchor(event));
        action.href = url.href;
      } else {
        action.type = 'button';
        action.setAttribute('aria-haspopup', 'dialog');
        action.addEventListener('click', () => window.artsEventDetails.open(event, action));
      }
      card.append(action);
      list.append(card);
    }
    status.textContent = !events.length
      ? 'No upcoming events to show. Check the full calendar for updates.'
      : saved ? 'Showing saved events. Live calendar updates are delayed.' : '';
    status.hidden = !status.textContent;
  }, (error, hasData) => {
    status.textContent = hasData
      ? 'Live calendar updates are delayed. Check the full calendar for updates.'
      : 'Upcoming events could not be loaded. Visit the full calendar.';
    status.hidden = false;
  });
})();
