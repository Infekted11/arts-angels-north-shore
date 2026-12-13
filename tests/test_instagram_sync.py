import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('instagram_sync', Path(__file__).resolve().parents[1] / 'scripts/sync-instagram.py')
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

class InstagramSyncTests(unittest.TestCase):
    def test_latest_nine_sorted_and_video_thumbnails(self):
        rows = [{'id': str(i), 'timestamp': f'{i:03d}', 'permalink': f'https://www.instagram.com/p/{i}/', 'media_url': 'https://cdn.example/image.jpg'} for i in range(1, 91)]
        rows[-1].update(media_type='VIDEO', thumbnail_url='https://cdn.example/video.jpg')
        posts = sync.normalize(rows)
        self.assertEqual([p['id'] for p in posts], list(map(str, range(90, 81, -1))))
        self.assertEqual(posts[0]['image'], 'https://cdn.example/video.jpg')
        self.assertEqual(sync.normalize([dict(rows[0], permalink='javascript:alert(1)')]), [])

    def test_wrong_account_and_api_failure_preserve_snapshot(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'feed.json'
            output.write_text('saved snapshot')
            with patch.object(sync, 'api', return_value={'username': 'other'}):
                with self.assertRaises(ValueError): sync.sync('secret', output)
            self.assertEqual(output.read_text(), 'saved snapshot')
            with patch.object(sync, 'api', side_effect=RuntimeError('offline')):
                with self.assertRaises(RuntimeError): sync.sync('secret', output)
            self.assertEqual(output.read_text(), 'saved snapshot')

    def test_publishes_only_public_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'feed.json'
            with patch.object(sync, 'api', side_effect=[{'username': sync.ACCOUNT, 'user_id': '123'}, {'data': []}]):
                sync.sync('private-token', output)
            self.assertEqual(json.loads(output.read_text())['posts'], [])
            self.assertNotIn('private-token', output.read_text())

    def test_paginates_to_fill_grid(self):
        def row(i):
            return {'id': str(i), 'timestamp': f'{i:03d}', 'permalink': f'https://www.instagram.com/p/{i}/', 'media_url': 'https://cdn.example/image.jpg'}
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'feed.json'
            with patch.object(sync, 'api', side_effect=[
                {'username': sync.ACCOUNT, 'user_id': '123'},
                {'data': [row(i) for i in range(95, 100)], 'paging': {'next': 'unused', 'cursors': {'after': 'page2'}}},
                {'data': [row(i) for i in range(95)]},
            ]) as api:
                sync.sync('private-token', output)
            posts = json.loads(output.read_text())['posts']
            self.assertEqual(len(posts), 9)
            self.assertEqual(posts[0]['id'], '99')
            self.assertEqual(api.call_args.kwargs['after'], 'page2')
