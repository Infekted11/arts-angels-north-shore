(() => {
  const root = document.querySelector('[data-native-calendar]');
  if (!root) return;
  const zone = 'America/New_York';
  const todayParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(new Date()).map(p => [p.type, p.value]));
  const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
  let selected = today, month = today.slice(0, 7), data;
  const sharedKey = new URLSearchParams(window.location.search).get('event');
  let sharedPending = sharedKey !== null;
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
    const end = event.end || event.start;
    if (event.allDay) return end > day;
    return end.slice(0,10) > day || (end.slice(0,10) === day && end.slice(11,19) > '00:00:00');
  }).sort((a,b) => Number(b.allDay)-Number(a.allDay) || a.start.localeCompare(b.start));
  const rangeLabel = event => window.artsCalendarFeed.when(event);
  function eventButton(event, compact = false) {
    const button = make('button', compact ? 'calendar-grid-event' : 'calendar-agenda-event');
    button.type = 'button';
    button.dataset.status = event.status || '';
    button.setAttribute('aria-haspopup', 'dialog');
    button.dataset.eventKey = window.artsEventDetails.eventKey(event) || '';
    button.append(make('span', 'calendar-event-time', eventTime(event)), make('span', 'calendar-event-name', event.title));
    if (!compact && event.location) button.append(make('span', 'calendar-event-location', event.location));
    button.setAttribute('aria-label', `${event.title}, ${rangeLabel(event)}. View details`);
    button.addEventListener('click', () => window.artsEventDetails.open(event, button));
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
  $('#calendar-status').textContent = 'Loading events…';
  $('#calendar-retry').hidden = true;
  $('#calendar-body').hidden = true;
  const subscription = window.artsCalendarFeed.subscribe((next, saved) => {
    // Keep the modal trigger connected so closing restores focus.
    if (window.artsEventDetails.isOpen()) return;
    const firstLoad = !data;
    data = next;
    $('#calendar-month-picker').min=data.rangeStart.slice(0,7);
    $('#calendar-month-picker').max=shiftDay(data.rangeEnd,-1).slice(0,7);
    if (firstLoad && (today < data.rangeStart || today >= data.rangeEnd)) {month=data.rangeStart.slice(0,7);selected=data.rangeStart;}
    const sharedEvent = sharedPending && data.events.find(event => window.artsEventDetails.eventKey(event) === sharedKey);
    if (sharedEvent) { selected = sharedEvent.start.slice(0,10); month = selected.slice(0,7); }
    render();
    $('#calendar-status').textContent = saved ? 'Showing saved events. Live calendar updates are delayed.' : '';
    $('#calendar-retry').hidden = !saved;
    $('#calendar-updated').textContent = 'Updated ' + new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(data.updatedAt));
    $('#calendar-body').hidden = false;
    if (sharedPending) {
      if (sharedEvent) {
        sharedPending = false;
        $('#calendar-share-status').hidden = true;
        const trigger = [...root.querySelectorAll('.calendar-agenda-event')].find(button => button.dataset.eventKey === sharedKey);
        window.artsEventDetails.open(sharedEvent, trigger);
      } else {
        $('#calendar-share-status').textContent = 'This event is not in the available calendar. You can still browse the calendar or try again later.';
        $('#calendar-share-status').hidden = false;
        if (!saved) sharedPending = false;
      }
    }
  }, (error, hasData) => {
    $('#calendar-status').textContent = hasData ? 'Showing saved events. Live calendar updates are delayed.' : 'Events could not be loaded. Please try again.';
    $('#calendar-retry').hidden = false;
    if (sharedPending && !hasData) {
      $('#calendar-share-status').textContent = 'The linked event could not be loaded. Please try again or use the calendar links.';
      $('#calendar-share-status').hidden = false;
    }
  });
  $('#calendar-retry').addEventListener('click', () => subscription.refresh());
})();
