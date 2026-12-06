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
  window.artsCalendarFeed.subscribe(data => {
      time.hidden = true;
      location.hidden = true;
      if (description) {description.replaceChildren(); description.hidden = true;}
      link.href = new URL('calendar/', script.src).href;
      link.textContent = 'View Calendar';
      const now = new Date();
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now).map(part => [part.type, part.value]));
      const today = `${parts.year}-${parts.month}-${parts.day}`;
      const meeting = data.events
        .filter(event => typeof event.description === 'string' && event.description.trim().split(/\r?\n/)[0].trim().toLowerCase() === 'meeting')
        .filter(event => event.allDay ? event.start >= today : new Date(event.start) >= now)
        .sort((a, b) => a.start.slice(0,10).localeCompare(b.start.slice(0,10)) || Number(b.allDay) - Number(a.allDay) || new Date(a.start) - new Date(b.start))[0];
      if (!meeting) {
        date.textContent = 'No upcoming meeting scheduled.';
        return;
      }
      const begins = new Date(meeting.allDay ? meeting.start + 'T12:00:00Z' : meeting.start);
      date.textContent = format(begins, {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'});
      time.textContent = meeting.allDay ? 'All day' : format(begins, {hour: 'numeric', minute: '2-digit'}) + ' Eastern';
      time.hidden = false;
      location.textContent = meeting.location || '';
      location.hidden = !meeting.location;
      if (description) {
        const tokens = window.artsEventDescription.render(description, meeting);
        // Keep the existing Meeting metadata line out of the public copy.
        if (description.firstChild?.nodeType === 3) description.firstChild.textContent = description.firstChild.textContent.replace(/^\s*meeting\s*(?:\r?\n|$)/i, '');
        description.hidden = !tokens.some(token => token.url);
      }
      // Calendar details retain any joining instructions without inserting calendar HTML.
      if (typeof meeting.url === 'string' && meeting.url.startsWith('https://calendar.google.com/')) {
        link.href = meeting.url;
        link.textContent = 'View Meeting';
      }
    }, (error, hasData) => {
      if (!hasData) date.textContent = 'Meeting details are unavailable. Please check the calendar.';
    });
})();
