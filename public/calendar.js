(() => {
  const script = document.currentScript;
  const root = document.querySelector('[data-native-calendar]');
  if (!root) return;
  const dataURL = new URL('calendar-events.json', script.src);
  const zone = 'America/New_York';
  const todayParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(new Date()).map(p => [p.type, p.value]));
  const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
  let selected = today, month = today.slice(0, 7), data, lastTrigger;
  const $ = selector => root.querySelector(selector);
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const date = value => new Date(value.slice(0, 10) + 'T12:00:00Z');
  const dayLabel = value => new Intl.DateTimeFormat('en-US', {timeZone:'UTC', weekday:'long', month:'long', day:'numeric', year:'numeric'}).format(date(value));
  const monthLabel = value => new Intl.DateTimeFormat('en-US', {timeZone:'UTC', month:'long', year:'numeric'}).format(date(value + '-01'));
  const shiftDay = (value, count) => { const d = date(value); d.setUTCDate(d.getUTCDate() + count); return d.toISOString().slice(0,10); };
  const timeLabel = value => new Intl.DateTimeFormat('en-US', {timeZone:zone, hour:'numeric', minute:'2-digit'}).format(new Date(value));
  const eventTime = event => event.allDay ? 'All day' : timeLabel(event.start);
  const eventsOn = day => data.events.filter(event => {
    if (event.start.slice(0,10) > day) return false;
    if (event.start.slice(0,10) === day) return true;
    if (event.allDay) return event.end > day;
    return event.end.slice(0,10) > day || (event.end.slice(0,10) === day && event.end.slice(11,19) > '00:00:00');
  }).sort((a,b) => Number(b.allDay)-Number(a.allDay) || a.start.localeCompare(b.start));
  const rangeLabel = event => {
    if (event.allDay) {
      const last = shiftDay(event.end, -1);
      return dayLabel(event.start) + (last > event.start ? ' – ' + dayLabel(last) : '') + ' · All day';
    }
    return dayLabel(event.start) + ' · ' + timeLabel(event.start) + (event.end !== event.start ? ' – ' + (event.start.slice(0,10) !== event.end.slice(0,10) ? dayLabel(event.end) + ', ' : '') + timeLabel(event.end) : '') + ' Eastern';
  };
  const dialog = $('#calendar-event-dialog');
  function showEvent(event, trigger) {
    lastTrigger = trigger;
    $('#calendar-event-title').textContent = event.title;
    $('#calendar-event-date').textContent = rangeLabel(event);
    $('#calendar-event-location').textContent = event.location;
    $('#calendar-event-location').hidden = !event.location;
    $('#calendar-event-description').textContent = event.description;
    $('#calendar-event-description').hidden = !event.description;
    const link = $('#calendar-event-link');
    if (event.url && new URL(event.url).hostname === 'calendar.google.com') {
      link.href = event.url;
      link.hidden = false;
    } else link.hidden = true;
    dialog.showModal();
  }
  $('#calendar-event-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => lastTrigger?.focus());
  function eventButton(event, compact = false) {
    const button = make('button', compact ? 'calendar-grid-event' : 'calendar-agenda-event');
    button.type = 'button';
    button.append(make('span', 'calendar-event-time', eventTime(event)), make('span', 'calendar-event-name', event.title));
    if (!compact && event.location) button.append(make('span', 'calendar-event-location', event.location));
    button.setAttribute('aria-label', `${event.title}, ${rangeLabel(event)}. View details`);
    button.addEventListener('click', () => showEvent(event, button));
    return button;
  }
  function renderAgenda() {
    $('#calendar-day-heading').textContent = dayLabel(selected);
    const agenda = $('#calendar-agenda');
    const events = eventsOn(selected);
    agenda.replaceChildren();
    if (!events.length) agenda.append(make('p', 'calendar-empty', 'No events scheduled.'));
    events.forEach(event => agenda.append(eventButton(event)));
  }
  function selectDay(value, focus = false) {
    selected = value;
    if (value.slice(0,7) !== month) month = value.slice(0,7);
    render();
    if (focus) root.querySelector(`[data-date="${value}"]`)?.focus();
  }
  function render() {
    $('#calendar-month-heading').textContent = monthLabel(month);
    $('#calendar-month-picker').value = month;
    $('#calendar-prev').disabled = month <= data.rangeStart.slice(0,7);
    $('#calendar-next').disabled = month >= shiftDay(data.rangeEnd, -1).slice(0,7);
    const grid = $('#calendar-days'); grid.replaceChildren();
    const first = month + '-01';
    const start = shiftDay(first, -date(first).getUTCDay());
    const last = new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7)), 0));
    const count = Math.ceil((date(first).getUTCDay() + last.getUTCDate()) / 7) * 7;
    let row;
    for (let i=0; i<count; i++) {
      if (i % 7 === 0) {row = make('div', 'calendar-week'); row.setAttribute('role', 'row'); grid.append(row);}
      const day = shiftDay(start, i), events = eventsOn(day), outside = day.slice(0,7) !== month;
      const cell = make('div', 'calendar-day' + (outside ? ' is-outside' : '') + (day === selected ? ' is-selected' : '') + (day === today ? ' is-today' : ''));
      cell.setAttribute('role', 'cell');
      const button = make('button', 'calendar-date', String(Number(day.slice(8))));
      button.type = 'button'; button.dataset.date = day;
      button.setAttribute('aria-label', `${dayLabel(day)}${day===today?', today':''}, ${events.length} ${events.length===1?'event':'events'}`);
      button.setAttribute('aria-pressed', String(day === selected));
      if (day === today) button.setAttribute('aria-current', 'date');
      button.disabled = day < data.rangeStart || day >= data.rangeEnd;
      button.addEventListener('click', () => selectDay(day, true));
      button.addEventListener('keydown', e => {
        const offset = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-7, ArrowDown:7}[e.key];
        if (offset === undefined) return;
        const next = shiftDay(day, offset);
        if (next < data.rangeStart || next >= data.rangeEnd) return;
        e.preventDefault(); selectDay(next, true);
      });
      cell.append(button);
      if (events.length) {
        const dots = make('span', 'calendar-event-dots', '•'.repeat(Math.min(events.length,3))); dots.setAttribute('aria-hidden','true'); cell.append(dots);
      }
      const list = make('div', 'calendar-cell-events');
      if (!outside) {
        events.slice(0,2).forEach(event => list.append(eventButton(event,true)));
        if (events.length > 2) {const more=make('button','calendar-more',`+${events.length-2} more`);more.type='button';more.addEventListener('click',()=>{selectDay(day);$('#calendar-day-heading').focus();});list.append(more);}
      }
      cell.append(list); row.append(cell);
    }
    renderAgenda();
  }
  function navigate(offset) {
    const next = new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7))-1+offset, 1)).toISOString().slice(0,7);
    if (next < data.rangeStart.slice(0,7) || next >= data.rangeEnd.slice(0,7)) return;
    month=next;
    selected = month===today.slice(0,7) ? today : data.events.find(event=>event.start.startsWith(month))?.start.slice(0,10) || month+'-01';
    render();
  }
  $('#calendar-prev').addEventListener('click',()=>navigate(-1));
  $('#calendar-next').addEventListener('click',()=>navigate(1));
  $('#calendar-today').addEventListener('click',()=>selectDay(today));
  $('#calendar-month-picker').addEventListener('change',e=>{
    if (!/^\d{4}-\d{2}$/.test(e.target.value) || e.target.value < data.rangeStart.slice(0,7) || e.target.value >= data.rangeEnd.slice(0,7)) {e.target.value=month;return;}
    month=e.target.value;selected=month+'-01';render();
  });
  async function load() {
    $('#calendar-status').textContent = 'Loading events…';
    $('#calendar-retry').hidden = true;
    $('#calendar-body').hidden = true;
    try {
      const response = await fetch(dataURL, {cache:'no-cache'});
      if (!response.ok) throw new Error('Feed unavailable');
      data = await response.json();
      if (!Array.isArray(data.events) || !data.rangeStart || !data.rangeEnd) throw new Error('Invalid calendar data');
      $('#calendar-month-picker').min=data.rangeStart.slice(0,7);
      $('#calendar-month-picker').max=shiftDay(data.rangeEnd,-1).slice(0,7);
      if (today < data.rangeStart || today >= data.rangeEnd) {month=data.rangeStart.slice(0,7);selected=data.rangeStart;}
      render();
      const stale = Date.now()-Date.parse(data.updatedAt)>26*60*60*1000;
      $('#calendar-status').textContent = stale ? 'Showing saved events. Calendar updates are delayed.' : '';
      $('#calendar-updated').textContent = 'Updated ' + new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(data.updatedAt));
      $('#calendar-body').hidden = false;
    } catch (error) {
      $('#calendar-status').textContent = 'Events could not be loaded. Please try again.';
      $('#calendar-retry').hidden = false;
    }
  }
  $('#calendar-retry').addEventListener('click',load);
  load();
})();
