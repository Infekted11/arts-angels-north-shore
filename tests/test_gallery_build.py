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
        (self.root/'gallery/index.html').write_text('<html><body><header class="gallery-heading"><h1>Gallery</h1><p>Gallery description</p></header><div class="gallery-grid"></div></body></html>')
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
        for src in [ '/assets/../../secret.jpg', 'data:image/png;base64,AAAA', 'https://example.com/photo.jpg']:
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

    def test_continuous_grid_groups_newest_categories_first_and_keeps_uncategorized_photos(self):
        value = {'version': 1, 'categories': [{'id': 'music', 'name': 'Music'}, {'id': 'art', 'name': 'Art'}, {'id': 'empty', 'name': 'Empty'}],
                 'photos': [{**self.photo, 'id': 'a', 'categoryId': 'art'}, {**self.photo, 'id': 'b', 'categoryId': 'music'}, self.photo]}
        (self.root/'gallery/photos.json').write_text(json.dumps(value))
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual([i['data-category'] for i in soup.select('.gallery-grid img')], ['Art', 'Music', 'Uncategorized'])
        self.assertEqual(len(soup.select('.gallery-grid')), 1)
        self.assertFalse(soup.select('.gallery-category, h2'))
        self.assertEqual(len(soup.select('.gallery-grid img')), 3)
        build_gallery(self.root)
        self.assertEqual(len(BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser').select('.gallery-grid > figure')), 3)

    def test_upload_priority_moves_only_the_receiving_category(self):
        categories = [{'id': 'parent', 'name': 'Music', 'photoAddedOrder': 1},
                      {'id': 'child', 'name': 'Concert', 'parentId': 'parent'},
                      {'id': 'newer', 'name': 'Art'}]
        photos = [{**self.photo, 'id': category['id'], 'categoryId': category['id']} for category in categories]
        for target, expected in [('parent', ['parent', 'newer', 'child']), ('child', ['child', 'parent', 'newer'])]:
            with self.subTest(target=target):
                next_categories = [dict(category, **({'photoAddedOrder': 2} if category['id'] == target else {})) for category in categories]
                (self.root/'gallery/photos.json').write_text(json.dumps({'version': 1, 'categories': next_categories, 'photos': photos}))
                build_gallery(self.root)
                soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
                self.assertEqual([tile['data-category-id'] for tile in soup.select('.gallery-grid figure')], expected)

    def test_nested_views_and_event_index_use_only_published_catalog(self):
        categories = [{'id': 'music', 'name': 'Music', 'eventKeys': ['first', 'second']},
                      {'id': 'evening', 'name': '</script>Evening', 'parentId': 'music', 'eventKeys': ['second']},
                      {'id': 'empty', 'name': 'Empty', 'eventKeys': ['third']}]
        value = {'version': 1, 'categories': categories, 'photos': [{**self.photo, 'id': 'child', 'categoryId': 'evening'}, {**self.photo, 'categoryId': 'music'}]}
        (self.root/'gallery/photos.json').write_text(json.dumps(value))
        (self.root/'gallery/draft.json').write_text('private invalid draft with another association')
        (self.root/'calendar-events.json').write_text(json.dumps({'events': [{'title': 'Concert', 'url': 'https://calendar.google.com/calendar/event?eid=second', 'start': '2026-12-08'}]}))
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual([i['data-category'] for i in soup.select('.gallery-grid img')], ['Music', 'Music > </script>Evening'])
        search = soup.select_one('.gallery-heading .gallery-search-open')
        self.assertEqual(search['aria-label'], 'Search gallery')
        self.assertEqual(search.get_text(strip=True), '')
        self.assertIsNotNone(search.select_one('svg[aria-hidden="true"]'))
        self.assertIsNone(soup.select_one('[data-gallery-navigation] .gallery-search-open'))
        self.assertFalse(soup.select('.gallery-choices, .gallery-event-links'))
        data = json.loads(soup.select_one('#gallery-view-data').string)
        self.assertEqual(data[1]['parentId'], 'music')
        self.assertIn('event=second', data[1]['eventLinks'][0]['href'])
        links = json.loads((self.root/'gallery/links.json').read_text())['destinations']
        self.assertEqual([link['id'] for link in links], ['music', 'evening'])
        self.assertEqual(links[0]['eventKeys'], ['first', 'second'])
        self.assertEqual(links[1]['href'], 'gallery/#gallery-category-evening')
        self.assertNotIn('private invalid', str(soup))

    def test_invalid_hierarchy_and_event_keys_fail_build(self):
        for categories in [
            [{'id': 'bad', 'name': 'Bad', 'parentId': 'missing'}],
            [{'id': 'a', 'name': 'A'}, {'id': 'b', 'name': 'B', 'parentId': 'a'}, {'id': 'c', 'name': 'C', 'parentId': 'b'}],
            [{'id': 'bad', 'name': 'Bad', 'eventKeys': ['duplicate', 'duplicate']}],
            [{'id': 'bad', 'name': 'Bad', 'eventKeys': ['bad/url']}],
        ]:
            (self.root/'gallery/photos.json').write_text(json.dumps({'version': 1, 'categories': categories, 'photos': []}))
            with self.assertRaises(ValueError):
                build_gallery(self.root)

    def test_missing_category_and_duplicate_categories_fail_build(self):
        for categories in [[], [{'id': 'music', 'name': 'Music'}, {'id': 'music', 'name': 'Other'}]]:
            value = {'version': 1, 'categories': categories, 'photos': [{**self.photo, 'categoryId': 'music'}]}
            (self.root/'gallery/photos.json').write_text(json.dumps(value))
            with self.assertRaises(ValueError):
                build_gallery(self.root)

    def test_missing_image_uses_placeholder(self):
        self.write([{**self.photo, 'src': '/assets/missing.jpg'}])
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual(soup.img['src'], '/gallery/image-unavailable.svg')
        self.assertEqual(soup.img['width'], '640')

    def test_variants_preserve_originals_dimensions_and_no_upscaling(self):
        from PIL import Image
        original = self.root/'assets/photo.jpg'
        Image.new('RGB', (1200, 800), 'red').save(original)
        before = original.read_bytes()
        self.write([self.photo])
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual(original.read_bytes(), before)
        self.assertEqual((soup.img['width'], soup.img['height']), ('1200', '800'))
        self.assertIn('320w', soup.img['srcset'])
        self.assertIn('640w', soup.img['srcset'])
        self.assertTrue(soup.img['data-preview-src'].endswith('-1200.webp'))
        self.assertEqual(len(list((self.root/'gallery/optimized').glob('*.webp'))), 3)
        Image.new('RGBA', (80, 40), (0, 0, 0, 0)).save(self.root/'assets/small.png')
        self.write([{**self.photo, 'src': '/assets/small.png'}])
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        with Image.open(self.root/soup.img['src'].lstrip('/')) as small:
            self.assertEqual(small.size, (80, 40))
            self.assertEqual(small.mode, 'RGBA')

    def test_animated_files_are_not_flattened(self):
        from PIL import Image
        path = self.root/'assets/animated.gif'
        Image.new('RGB', (40, 30), 'red').save(path, save_all=True,
            append_images=[Image.new('RGB', (40, 30), 'blue')], duration=100, loop=0)
        self.write([{**self.photo, 'src': '/assets/animated.gif'}])
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual(soup.img['src'], '/assets/animated.gif')
        self.assertEqual(soup.img['width'], '40')
        self.assertNotIn('srcset', soup.img.attrs)

    def test_eager_tile_follows_rendered_category_order(self):
        value = {'version': 1, 'categories': [{'id': 'first', 'name': 'First'}, {'id': 'last', 'name': 'Last'}],
                 'photos': [{**self.photo, 'categoryId': 'first'}, {**self.photo, 'id': 'second', 'categoryId': 'last'}]}
        (self.root/'gallery/photos.json').write_text(json.dumps(value))
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual([i['loading'] for i in soup.select('img')], ['eager', 'lazy'])
        self.assertEqual(soup.select_one('.gallery-grid img')['data-category'], 'Last')

    def test_exif_orientation_is_applied_before_dimensions(self):
        from PIL import Image
        image = Image.new('RGB', (80, 40), 'red')
        exif = image.getexif()
        exif[274] = 6
        image.save(self.root/'assets/photo.jpg', exif=exif)
        self.write([self.photo])
        build_gallery(self.root)
        soup = BeautifulSoup((self.root/'gallery/index.html').read_text(), 'html.parser')
        self.assertEqual((soup.img['width'], soup.img['height']), ('40', '80'))
        with Image.open(self.root/soup.img['src'].lstrip('/')) as variant:
            self.assertEqual(variant.size, (40, 80))
