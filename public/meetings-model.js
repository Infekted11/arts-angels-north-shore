export const isMeetingEvent = event => Boolean(event?.meeting || /(?:^|\n)\s*\[meeting\]\s*(?=\n|$)/i.test(event?.description || ''));
export const slidePath = /^\/(?:assets\/[A-Za-z0-9_-]+\.(?:pdf|pptx?)|uploads\/meetings\/[a-f0-9-]{36}\.(?:pdf|pptx?))$/;
export function validateMeeting(meeting, draft = false) {
  if (!meeting || !/^[A-Za-z0-9_-]{1,80}$/.test(meeting.id) || typeof meeting.title !== 'string' || !meeting.title.trim() || meeting.title.length > 250 || typeof meeting.description !== 'string' || meeting.description.length > 5000) throw new Error('Enter a title and an optional description of up to 5,000 characters.');
  const event = meeting.event;
  let url;
  try { url = new URL(event?.url); } catch {}
  if (!event || !isMeetingEvent(event) || !event.id || typeof event.title !== 'string' || !Number.isFinite(Date.parse(event.start)) || url?.origin !== 'https://calendar.google.com' || !/^\/calendar\/event\/?$/.test(url.pathname) || !/^[\w-]{1,2048}$/.test(url.searchParams.get('eid') || '')) throw new Error('Link a calendar event with the [Meeting] tag.');
  if (meeting.slides !== null) {
    const slides = meeting.slides;
    if (!slides || typeof slides.name !== 'string' || !slides.name.trim() || slides.name.length > 250 || typeof slides.url !== 'string' || !(slidePath.test(slides.url) || draft && /^data:(?:application\/pdf|application\/vnd.ms-powerpoint|application\/vnd.openxmlformats-officedocument.presentationml.presentation);base64,[A-Za-z0-9+/]+={0,2}$/.test(slides.url))) throw new Error('Upload meeting slides as a PDF, PPT or PPTX file.');
  }
  return meeting;
}
export function validateMeetings(value, draft = false) {
  if (value?.version !== 1 || !Array.isArray(value.meetings) || value.meetings.length > 200) throw new Error('Invalid meetings catalog.');
  const ids = new Set();
  for (const meeting of value.meetings) {
    validateMeeting(meeting, draft);
    if (ids.has(meeting.id)) throw new Error('Duplicate meeting.');
    ids.add(meeting.id);
  }
  return value;
}
export function pastMeetings(meetings, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  return meetings.filter(m => m.event.allDay ? (m.event.end ? m.event.end <= today : m.event.start < today) : new Date(m.event.end || m.event.start) < now).sort((a,b)=>b.event.start.localeCompare(a.event.start));
}
