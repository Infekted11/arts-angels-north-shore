(() => {
  const script = document.currentScript;
  const date = document.getElementById('meeting-date');
  if (!date) return;
  const time = document.getElementById('meeting-time');
  const location = document.getElementById('meeting-location');
  const link = document.getElementById('meeting-link');
  const description = document.getElementById('meeting-description');
  const zone = 'America/New_York';
  const format = (value, options) => new Intl.DateTimeFormat('en-US', {timeZone: zone, ...options}).format(value);
  let descriptionKey;
  function renderDescription(meeting) {
    if (!description) return;
    const key = JSON.stringify(meeting || null);
    if (descriptionKey === key) return;
    descriptionKey = key;
    description.querySelector('dialog[open]')?.close();
    description.replaceChildren();
    description.hidden = true;
    if (!meeting) return;
    const tokens = window.artsEventDescription.parse(meeting);
    const meet = tokens.find(token => token.url && new URL(token.url).hostname === 'meet.google.com');
    if (!meet) {
      window.artsEventDescription.render(description, meeting);
      description.hidden = !tokens.some(token => token.url);
      return;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'google-meet-trigger';
    button.textContent = 'Google Meet details';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'google-meet-dialog');
    const dialog = document.createElement('dialog');
    dialog.id = 'google-meet-dialog';
    dialog.className = 'google-meet-dialog';
    dialog.setAttribute('aria-labelledby', 'google-meet-title');
    dialog.innerHTML = `<div class="google-meet-header"><img class="google-meet-logo" alt="Google Meet" width="48" height="40"><button type="button" class="google-meet-close" aria-label="Close Google Meet details" autofocus>×</button></div><h2 id="google-meet-title">Join the meeting</h2><p class="google-meet-when"></p><p class="google-meet-location"></p><div class="google-meet-information"></div>`;
    dialog.querySelector('img').src = new URL('google-meet.svg', script.src).href;
    dialog.querySelector('.google-meet-when').textContent = `${date.textContent} · ${time.textContent}`;
    dialog.querySelector('.google-meet-location').textContent = meeting.location || '';
    window.artsEventDescription.render(dialog.querySelector('.google-meet-information'), meeting);
    for (const anchor of dialog.querySelectorAll('a')) {
      if (new URL(anchor.href).hostname === 'meet.google.com') {
        anchor.textContent = 'Join with Google Meet';
        anchor.classList.add('google-meet-join');
      }
    }
    button.addEventListener('click', () => dialog.showModal());
    dialog.querySelector('.google-meet-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      const bounds = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
    });
    description.append(button, dialog);
    description.hidden = false;
  }
  window.artsCalendarFeed.subscribe(data => {
      time.hidden = true;
      location.hidden = true;
      link.href = new URL('calendar/', script.src).href;
      link.textContent = 'View Calendar';
      const now = new Date();
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now).map(part => [part.type, part.value]));
      const today = `${parts.year}-${parts.month}-${parts.day}`;
      const meeting = data.events
        .filter(event => !event.status && (event.meeting || /(?:^|\n)\s*\[meeting\]\s*(?=\n|$)/i.test(event.description || '')))
        .filter(event => event.allDay ? event.start >= today : new Date(event.start) >= now)
        .sort((a, b) => a.start.slice(0,10).localeCompare(b.start.slice(0,10)) || Number(b.allDay) - Number(a.allDay) || new Date(a.start) - new Date(b.start))[0];
      if (!meeting) {
        renderDescription(null);
        date.textContent = 'No upcoming meeting scheduled.';
        return;
      }
      const begins = new Date(meeting.allDay ? meeting.start + 'T12:00:00Z' : meeting.start);
      date.textContent = format(begins, {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'});
      time.textContent = meeting.allDay ? 'All day' : format(begins, {hour: 'numeric', minute: '2-digit'}) + ' Eastern';
      time.hidden = false;
      location.textContent = meeting.location || '';
      location.hidden = !meeting.location;
      renderDescription(meeting);
      const eventURL = window.artsEventDetails.shareURL(meeting);
      if (eventURL) {
        link.href = eventURL;
        link.textContent = 'View Meeting';
      }
    }, (error, hasData) => {
      if (!hasData) date.textContent = 'Meeting details are unavailable. Please check the calendar.';
    });
})();
