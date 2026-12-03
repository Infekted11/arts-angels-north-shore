import sys
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from build_blog import load_posts, sanitize_post_html
from bs4 import BeautifulSoup

class BlogBuildTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.posts, self.public = self.root/'posts', self.root/'public'
        (self.posts/'images').mkdir(parents=True)
        (self.public/'assets').mkdir(parents=True)
        (self.posts/'images/concert photo.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
        (self.public/'assets/logo.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    def write_post(self, body, name='2026-12-02-concert.md', route=None):
        route_line = f'permalink: {route}\n' if route else ''
        (self.posts/name).write_text('---\ntitle: Concert\ndate: 2026-12-02\nexcerpt: A school concert\n' + route_line + '---\n\n' + body)
    def test_wiki_images_with_local_paths_and_code_literals(self):
        self.write_post('[[images/concert photo.svg|The concert]]\n\n[[/assets/logo.svg]]\n\n`[[missing.png]]`\n\n```text\n[[missing.png]]\n```')
        post = load_posts(self.posts,self.public)[0]
        soup = BeautifulSoup(post['body'],'html.parser')
        images=soup.select('img')
        self.assertEqual([i['src'] for i in images], ['/posts/images/concert%20photo.svg','/assets/logo.svg'])
        self.assertEqual(images[0]['alt'],'The concert')
        self.assertEqual(soup.select_one('code').get_text(),'[[missing.png]]')
        self.assertEqual(post['url'],'/2026/12/02/concert/')
    def test_missing_or_escaping_images_fail_build(self):
        for reference in ['missing.svg','../../secret.svg','https://example.com/photo.svg']:
            with self.subTest(reference=reference):
                self.write_post('[['+reference+']]')
                with self.assertRaises(ValueError):load_posts(self.posts,self.public)
    def test_duplicate_routes_fail_instead_of_overwriting(self):
        self.write_post('First',route='/2026/12/02/concert/')
        self.write_post('Second',name='another.md',route='/2026/12/02/concert/')
        with self.assertRaisesRegex(ValueError,'duplicate permalink'):load_posts(self.posts,self.public)
    def test_missing_pdf_fails_and_valid_pdf_has_titled_preview(self):
        self.write_post('[Meeting slides](/assets/slides.pdf)')
        with self.assertRaisesRegex(ValueError,'missing PDF'):load_posts(self.posts,self.public)
        (self.public/'assets/slides.pdf').write_bytes(b'%PDF-1.4')
        soup=BeautifulSoup(load_posts(self.posts,self.public)[0]['body'],'html.parser')
        self.assertEqual(soup.iframe['title'],'Concert — PDF preview')
        self.assertEqual(soup.a['href'],'/assets/slides.pdf')

class EditorPostTests(unittest.TestCase):
    setUp = BlogBuildTests.setUp
    write_post = BlogBuildTests.write_post
    def test_attachment_presentation_survives_without_editor_controls(self):
        body = sanitize_post_html('<p><a class="post-attachment" href="/uploads/post/notes.txt">notes.txt</a><button class="remove-attachment">Delete</button></p>')
        soup = BeautifulSoup(body, 'html.parser')
        self.assertEqual(soup.a['class'], ['post-attachment'])
        self.assertEqual(soup.a.get_text(), 'notes.txt')
        self.assertIsNone(soup.button)

    def test_json_override_and_unpublish_do_not_leak_into_listing(self):
        self.write_post('Original published contents')
        original = load_posts(self.posts,self.public)[0]
        edited = {**original, 'title':'Edited title', 'body':'<p>Edited body</p><script>alert(1)</script><img src="javascript:alert(1)" onerror="bad()">', 'updatedAt':'2026-12-02T12:00:00Z'}
        source = self.posts/(original['id']+'.json')
        source.write_text(json.dumps(edited))
        result = load_posts(self.posts,self.public)
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]['title'],'Edited title')
        self.assertNotIn('script',result[0]['body'])
        self.assertNotIn('javascript:',result[0]['body'])
        self.assertNotIn('onerror',result[0]['body'])
        source.write_text(json.dumps({'id':original['id'],'unpublished':True}))
        self.assertEqual(load_posts(self.posts,self.public),[])
        (self.posts/'drafts').mkdir()
        (self.posts/'drafts'/'private.json').write_text('{"title":"PRIVATE"}')
        self.assertEqual(load_posts(self.posts,self.public),[])

if __name__ == '__main__':unittest.main()
