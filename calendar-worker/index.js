import ICAL from 'ical.js';
const ID = '6ffd0680343aba57dd1becb7757e18fa6c65c1fa19b29ce38a5c6f2c3f645cba@group.calendar.google.com';
const FEED = `https://calendar.google.com/calendar/ical/${encodeURIComponent(ID)}/public/basic.ics`;
const ZONE = 'America/New_York';
// Google may omit VTIMEZONE when the feed currently contains only UTC dates.
const eastern = new ICAL.Component(ICAL.parse(`BEGIN:VTIMEZONE\r\nTZID:America/New_York\r\nBEGIN:DAYLIGHT\r\nDTSTART:20070311T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0400\r\nEND:DAYLIGHT\r\nBEGIN:STANDARD\r\nDTSTART:20071104T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU\r\nTZOFFSETFROM:-0400\r\nTZOFFSETTO:-0500\r\nEND:STANDARD\r\nEND:VTIMEZONE`));
function local(time) {
  if (time.isDate) return time.toString();
  const value = time.zone === ICAL.Timezone.localTimezone ? time.toString() : time.convertToZone(ICAL.TimezoneService.get(ZONE)).toString();
  const zoned = time.zone === ICAL.Timezone.localTimezone ? ICAL.Time.fromString(value) : time.convertToZone(ICAL.TimezoneService.get(ZONE));
  const offset = time.zone === ICAL.Timezone.localTimezone ? ICAL.TimezoneService.get(ZONE).utcOffset(zoned) : zoned.utcOffset();
  return value.replace(/Z$/, '') + (offset < 0 ? '-' : '+') + String(Math.floor(Math.abs(offset)/3600)).padStart(2,'0') + ':' + String(Math.abs(offset)%3600/60).padStart(2,'0');
}
function plain(value = '') {
  return String(value ?? '').replace(/<(?:br|p|div|li)\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim();
}
export function normalize(raw, now = new Date()) {
  ICAL.TimezoneService.reset();
  ICAL.TimezoneService.register(ZONE, new ICAL.Timezone(eastern));
  const calendar = new ICAL.Component(ICAL.parse(raw));
  if (calendar.name !== 'vcalendar') throw new Error('Invalid calendar');
  for (const component of calendar.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(component.getFirstPropertyValue('tzid'), new ICAL.Timezone(component));
  const rangeStart = `${now.getUTCFullYear()-1}-01-01`, rangeEnd = `${now.getUTCFullYear()+3}-01-01`;
  const events = [];
  for (const component of calendar.getAllSubcomponents('vevent')) {
    const event = new ICAL.Event(component);
    if (event.isRecurrenceException()) continue;
    const append = (item, start, end, recurrence) => {
      if (item.component.getFirstPropertyValue('status') === 'CANCELLED') return;
      const begins = local(start), ends = local(end);
      if (begins.slice(0,10) >= rangeEnd || ends.slice(0,10) < rangeStart) return;
      let eid = event.uid.replace(/@google.com$/, '');
      if (recurrence) eid += '_' + (recurrence.isDate ? recurrence.toICALString() : recurrence.convertToZone(ICAL.Timezone.utcTimezone).toICALString());
      const encoded = btoa(`${eid} ${ID.replace('@group.calendar.google.com','@g')}`).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      events.push({id: event.uid+'/'+begins, title: item.summary || 'Untitled event', start: begins, end: ends, allDay: start.isDate, location: item.location || '', description: plain(item.description), descriptionSource: String(item.description || ''), url: `https://calendar.google.com/calendar/event?eid=${encoded}&ctz=${ZONE}`});
    };
    if (event.isRecurring()) {
      const iterator = event.iterator();
      let next, count = 0;
      while ((next = iterator.next())) {
        if (++count > 100000) throw new Error('Recurrence limit exceeded');
        if (next.toString().slice(0,10) >= rangeEnd) break;
        const detail = event.getOccurrenceDetails(next);
        append(detail.item, detail.startDate, detail.endDate, next);
      }
    } else append(event, event.startDate, event.endDate);
  }
  events.sort((a,b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  return {calendarName: calendar.getFirstPropertyValue('x-wr-calname') || 'Arts Angels Calendar', timeZone: ZONE, updatedAt: now.toISOString(), rangeStart, rangeEnd, events};
}
export function createWorker(fetchFeed = fetch) {
  return {async fetch(request) {
    const headers = {'Access-Control-Allow-Origin':'*', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'};
    if (request.method !== 'GET') return new Response('Method not allowed', {status:405, headers});
    if (new URL(request.url).pathname !== '/events') return new Response('Not found', {status:404, headers});
    try {
      const response = await fetchFeed(FEED, {headers:{'Cache-Control':'no-cache'}, cf:{cacheTtl:0}, signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw new Error('Google Calendar unavailable');
      const raw = await response.text();
      if (raw.length > 10000000) throw new Error('Feed too large');
      return Response.json(normalize(raw), {headers});
    } catch {
      return Response.json({error:'Calendar temporarily unavailable'}, {status:502, headers});
    }
  }};
}
export default createWorker();
