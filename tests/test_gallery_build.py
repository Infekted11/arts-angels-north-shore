import json
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import unittest
from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
from build_gallery import build_gallery


class GalleryBuildTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root/'gallery').mkdir()
        (self.root/'assets').mkdir()
        (self.root/'assets/photo.jpg').write_bytes(b'photo')
        (self.root/'gallery/index.html').write_text('<html><body><div class="gallery-grid"></div></body></html>')
        self.photo = {'id': 'photo', 'src': '/assets/photo.jpg', 'alt': 'Concert <photo> & friends'}

    def write(self, photos):
        (self.root/'gallery/photos.json').write_text(json.dumps({'version': 1, 'photos': photos}))

    def test_published_catalog_renders_accessible_preview_and_ignores_private_draft(self):
        self.write([self.photo])
        (self.root/'gallery/draft.json').write_text('private invalid draft')
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual(soup.img['alt'], self.photo['alt'])
        self.assertEqual(soup.img['role'], 'button')
        self.assertEqual(soup.img['tabindex'], '0')
        self.assertEqual(soup.img['src'], self.photo['src'])
        self.assertNotIn('private invalid draft', str(soup))

    def test_missing_and_unsafe_photos_fail_before_publication(self):
        for src in ['/assets/missing.jpg', '/assets/../../secret.jpg', 'data:image/png;base64,AAAA', 'https://example.com/photo.jpg']:
            with self.subTest(src=src):
                self.write([{**self.photo, 'src': src}])
                with self.assertRaises(ValueError):
                    build_gallery(self.root)

    def test_empty_gallery_removes_previous_photos(self):
        self.write([self.photo])
        build_gallery(self.root)
        self.write([])
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertIsNone(soup.img)
        self.assertIn('No photos yet.', soup.get_text())

    def test_published_upload_is_included_in_gallery(self):
        src = '/uploads/gallery/01234567-0123-0123-0123-0123456789ab.png'
        target = self.root/src.lstrip('/')
        target.parent.mkdir(parents=True)
        target.write_bytes(b'uploaded image')
        self.write([{**self.photo, 'src': src}])
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual(soup.img['src'], src)

    def test_category_sections_follow_creation_order_and_keep_uncategorized_photos(self):
        value = {'version': 1, 'categories': [{'id': 'music', 'name': 'Music'}, {'id': 'art', 'name': 'Art'}, {'id': 'empty', 'name': 'Empty'}],
                 'photos': [{**self.photo, 'id': 'a', 'categoryId': 'art'}, {**self.photo, 'id': 'b', 'categoryId': 'music'}, self.photo]}
        (self.root/'gallery/photos.json').write_text(json.dumps(value))
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual([h.get_text() for h in soup.select('.gallery-category h2')], ['Music', 'Art', 'Uncategorized'])
        self.assertEqual(len(soup.select('.gallery-grid img')), 3)
        build_gallery(self.root)
        self.assertEqual(len(BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser').select('.gallery-category')), 3)

    def test_missing_category_and_duplicate_categories_fail_build(self):
        for categories in [[], [{'id': 'music', 'name': 'Music'}, {'id': 'music', 'name': 'Other'}]]:
            value = {'version': 1, 'categories': categories, 'photos': [{**self.photo, 'categoryId': 'music'}]}
            (self.root/'gallery/photos.json').write_text(json.dumps(value))
            with self.assertRaises(ValueError):
                build_gallery(self.root)
