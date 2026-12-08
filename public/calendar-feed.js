(() => {
  const savedURL = new URL('calendar-events.json', document.currentScript.src);
  const liveURL = 'https://arts-angels-calendar.artsangelsnorthshore.workers.dev/events';
  const format = (date, options) => new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', ...options}).format(date);
  // Shared by the homepage and volunteer listings. All-day ends are exclusive.
  function upcoming(events, now = new Date()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now).map(p => [p.type, p.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    return events.filter(event => typeof event.start === 'string' && Number.isFinite(Date.parse(event.start)) && (event.allDay
      ? (event.end || event.start) > today || event.start === today
      : new Date(event.end || event.start) > now))
      .sort((a, b) => a.start.slice(0, 10).localeCompare(b.start.slice(0, 10)) || Number(b.allDay) - Number(a.allDay) || new Date(a.start) - new Date(b.start));
  }
  function dateTime(event) {
    if (!event.start || !Number.isFinite(Date.parse(event.start))) return {};
    const allDay = event.allDay || /^\d{4}-\d{2}-\d{2}$/.test(event.start);
    const start = new Date(allDay ? event.start + 'T12:00:00Z' : event.start);
    const end = event.end && Number.isFinite(Date.parse(event.end)) ? new Date(allDay ? event.end + 'T12:00:00Z' : event.end) : null;
    const dateOptions = {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'};
    let date = format(start, dateOptions);
    if (allDay) {
      if (end) {
        end.setUTCDate(end.getUTCDate() - 1);
        if (end > start) date += ' – ' + format(end, {month: 'long', day: 'numeric', year: 'numeric'});
      }
      return {date, time: 'All day'};
    }
    let time = format(start, {hour: 'numeric', minute: '2-digit'});
    if (end && end > start) {
      const sameDay = format(start, {year:'numeric',month:'numeric',day:'numeric'}) === format(end, {year:'numeric',month:'numeric',day:'numeric'});
      if (!sameDay) date += ' – ' + format(end, dateOptions);
      time += ' – ' + format(end, {hour: 'numeric', minute: '2-digit'});
    }
    return {date, time: time + ' Eastern'};
  }
  const when = event => Object.values(dateTime(event)).join(' · ');
  const eventAnchor = event => 'opportunity-' + encodeURIComponent(event.id || event.start + '-' + event.title);
  window.artsCalendarFeed = {
    upcoming, when, dateTime, eventAnchor,
    subscribe(onData, onError = () => {}) {
      let busy = false, lastData, stopped = false;
      async function read(url) {
        const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(20000)});
        if (!response.ok) throw new Error('Calendar unavailable');
        const data = await response.json();
        if (!Array.isArray(data.events) || !data.rangeStart || !data.rangeEnd || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('Invalid calendar');
        // Keep the calendar marker as metadata, never as visible description text.
        return {...data, events: data.events.map(event => {
          const description = typeof event.description === 'string' ? event.description : '';
          const volunteer = /\[volunteer\]\s*$/i.test(description);
          const meeting = /(?:^|\n)\s*\[meeting\]\s*(?=\n|$)/i.test(description);
          const status = /\[canceled\]/i.test(description) ? 'Canceled' : /\[postponed\]/i.test(description) ? 'Postponed' : '';
          const title = status ? `[${status}] ${event.title}` : event.title;
          return {...event, title, volunteer, meeting, status, description: description.replace(/\[(?:meeting|canceled|postponed)\]/gi, '').replace(/\s*\[volunteer\]\s*$/i, '').trim()};
        })};
      }
      async function refresh() {
        if (busy || stopped || document.hidden) return;
        busy = true;
        try {
          let data, saved = false;
          try { data = await read(liveURL); }
          catch (error) {
            if (lastData) { onError(error, true); return; }
            data = await read(savedURL); saved = true;
          }
          if (stopped) return;
          lastData = data;
          onData(data, saved);
        } catch (error) { if (!stopped) onError(error, Boolean(lastData)); }
        finally { busy = false; }
      }
      const timer = setInterval(refresh, 30000);
      document.addEventListener('visibilitychange', refresh);
      refresh();
      return {refresh, stop() { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); }};
    }
  };
})();
