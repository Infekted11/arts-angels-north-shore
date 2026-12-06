import importlib.util
from pathlib import Path
import unittest
import base64
from urllib.parse import urlsplit, parse_qs
from datetime import datetime, timezone

spec = importlib.util.spec_from_file_location('sync_calendar', Path(__file__).resolve().parents[1] / 'scripts/sync-calendar.py')
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

class CalendarSyncTests(unittest.TestCase):
    def test_plain_description_keeps_query_strings(self):
        value = 'Livestream: https://example.com/watch?x=1&copy=2&index=4#live'
        self.assertEqual(sync.plain_text(value), value)
        self.assertEqual(sync.plain_text(value.replace('&', '&amp;')), value)
    def test_recurrence_exception_timezone_and_cancellation(self):
        feed = b'''BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:weekly@google.com\r
DTSTART;TZID=America/New_York:20261025T190000\r
DTEND;TZID=America/New_York:20261025T200000\r
RRULE:FREQ=WEEKLY;COUNT=3\r
EXDATE;TZID=America/New_York:20261101T190000\r
SUMMARY:Weekly concert\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:cancelled@google.com\r
DTSTART:20261201T000000Z\r
DTEND:20261201T010000Z\r
SUMMARY:Cancelled\r
STATUS:CANCELLED\r
END:VEVENT\r
END:VCALENDAR\r
'''
        events = sync.normalize(feed, datetime(2026,12,2,tzinfo=timezone.utc))['events']
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]['start'], '2026-10-25T19:00:00-04:00')
        self.assertEqual(events[1]['start'], '2026-11-08T19:00:00-05:00')

    def test_all_day_exclusive_end_and_folded_description(self):
        feed = b'''BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:allday@google.com\r
DTSTART;VALUE=DATE:20261202\r
DTEND;VALUE=DATE:20261204\r
SUMMARY:Art show\r
DESCRIPTION:<b>Student</b>\\nExhibi\r
 tion\r
END:VEVENT\r
END:VCALENDAR\r
'''
        event = sync.normalize(feed, datetime(2026,12,2,tzinfo=timezone.utc))['events'][0]
        self.assertTrue(event['allDay'])
        self.assertEqual(event['end'], '2026-12-04')
        self.assertEqual(event['description'], 'Student\nExhibition')
        eid = parse_qs(urlsplit(event['url']).query)['eid'][0]
        decoded = base64.urlsafe_b64decode(eid + '=' * (-len(eid) % 4)).decode()
        self.assertTrue(decoded.startswith('allday '), decoded)

    def test_labeled_description_source_preserves_destination_and_metadata(self):
        html = 'Meeting<br><a href="https://example.com/watch?x=1&amp;y=2#live">Watch concert</a><br>[volunteer]'
        raw = ('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:links@google.com\r\nDTSTART:20261208T190000Z\r\nDESCRIPTION:' + html + '\r\nEND:VEVENT\r\nEND:VCALENDAR').encode()
        event = sync.normalize(raw, datetime(2026,12,5,tzinfo=timezone.utc))['events'][0]
        self.assertEqual(event['descriptionSource'], html)
        self.assertIn('Watch concert', event['description'])
        self.assertTrue(event['description'].endswith('[volunteer]'))

if __name__ == '__main__':
    unittest.main()
