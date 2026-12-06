"""Fetch the public Arts Angels iCalendar feed and normalize event occurrences."""
import argparse
import base64
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from html import unescape
import json
import re
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import icalendar
import recurring_ical_events

CALENDAR_ID = '6ffd0680343aba57dd1becb7757e18fa6c65c1fa19b29ce38a5c6f2c3f645cba@group.calendar.google.com'
TIMEZONE = 'America/New_York'
FEED_URL = f'https://calendar.google.com/calendar/ical/{quote(CALENDAR_ID, safe="")}/public/basic.ics'

class PlainText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
    def handle_data(self, data):
        self.parts.append(data)
    def handle_starttag(self, tag, attrs):
        if tag in {'br', 'p', 'div', 'li'}:
            self.parts.append('\n')

def plain_text(value):
    value = str(value)
    if not re.search(r'<\/?[a-z][^>]*>|<!--', value, re.I):
        return re.sub(r'&(?:#[0-9]+|#x[\da-f]+|[a-z][a-z\d]*);', lambda match: unescape(match[0]), value, flags=re.I).strip()
    parser = PlainText()
    parser.feed(value)
    parser.close()
    return ''.join(parser.parts).strip()

def normalize(raw, now=None):
    now = now or datetime.now(timezone.utc)
    calendar = icalendar.Calendar.from_ical(raw)
    if calendar.name != 'VCALENDAR':
        raise ValueError('Google returned an invalid calendar')
    zone = ZoneInfo(TIMEZONE)
    start = date(now.year - 1, 1, 1)
    stop = date(now.year + 3, 1, 1)
    recurring_uids = {str(item.get('UID', '')) for item in calendar.walk('VEVENT')
                      if any(key in item for key in ('RRULE', 'RDATE', 'RECURRENCE-ID'))}
    events = []
    for item in recurring_ical_events.of(calendar).between(start, stop):
        if str(item.get('STATUS', '')).upper() == 'CANCELLED':
            continue
        begins = item.decoded('DTSTART')
        all_day = not isinstance(begins, datetime)
        ends = item.decoded('DTEND', None)
        if ends is None:
            ends = begins + item.decoded('DURATION', timedelta(days=1) if all_day else timedelta(0))
        def local(value):
            if isinstance(value, datetime):
                if value.tzinfo is None:
                    value = value.replace(tzinfo=zone)
                return value.astimezone(zone).isoformat()
            return value.isoformat()
        uid = str(item.get('UID', ''))
        # Google Calendar uses the short @g alias in public event identifiers.
        event_id = uid.removesuffix('@google.com')
        recurrence = item.get('RECURRENCE-ID')
        if recurrence is not None and uid in recurring_uids:
            stamp = recurrence.dt
            event_id += '_' + (stamp.astimezone(timezone.utc).strftime('%Y%m%dT%H%M%SZ') if isinstance(stamp, datetime) and stamp.tzinfo else stamp.strftime('%Y%m%d'))
        eid = base64.urlsafe_b64encode(f'{event_id} {CALENDAR_ID.replace("@group.calendar.google.com", "@g")}'.encode()).decode().rstrip('=')
        events.append({
            'id': uid + '/' + local(begins),
            'title': str(item.get('SUMMARY', 'Untitled event')),
            'start': local(begins), 'end': local(ends), 'allDay': all_day,
            'location': str(item.get('LOCATION', '')),
            'description': plain_text(item.get('DESCRIPTION', '')),
            'descriptionSource': str(item.get('DESCRIPTION', '')),
            'url': 'https://calendar.google.com/calendar/event?' + urlencode({'eid': eid, 'ctz': TIMEZONE}),
        })
    events.sort(key=lambda event: (event['start'], event['title']))
    return {'calendarName': str(calendar.get('X-WR-CALNAME', 'Arts Angels Calendar')),
            'timeZone': TIMEZONE, 'updatedAt': now.isoformat(),
            'rangeStart': start.isoformat(), 'rangeEnd': stop.isoformat(), 'events': events}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default='public/calendar-events.json')
    args = parser.parse_args()
    request = Request(FEED_URL, headers={'User-Agent': 'ArtsAngelsCalendar/1.0'})
    with urlopen(request, timeout=60) as response:
        raw = response.read(10_000_001)
    if len(raw) > 10_000_000:
        raise ValueError('Calendar exceeds the supported feed size')
    result = normalize(raw)
    target = Path(args.output)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix('.tmp')
    temporary.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(target)
    print(f'Synced {len(result["events"])} event occurrences from Google Calendar')

if __name__ == '__main__':
    main()
