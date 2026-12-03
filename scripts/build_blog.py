"""Render posts/*.md into article pages and listings. [[path|alt]] embeds images."""
import argparse
import json
from datetime import date, datetime
from html import escape
from pathlib import Path
import re
import shutil
from urllib.parse import quote, unquote, urlsplit
import xml.etree.ElementTree as etree

from bs4 import BeautifulSoup, Comment
import markdown
from markdown.extensions import Extension
from markdown.inlinepatterns import InlineProcessor
import yaml

ROOT = Path(__file__).resolve().parents[1]
IMAGE_TYPES = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'}

def media_path(reference, posts_dir, public_dir):
    reference = unquote(reference.strip())
    parsed = urlsplit(reference)
    if parsed.scheme or parsed.netloc or parsed.query or parsed.fragment or '\\' in reference:
        raise ValueError(f'Use a local image path: {reference}')
    if reference.startswith('/'):
        target = (public_dir / reference.lstrip('/')).resolve()
        boundary = public_dir.resolve()
        url = reference
    else:
        target = (posts_dir / reference).resolve()
        boundary = posts_dir.resolve()
        url = '/posts/' + reference
    if not target.is_relative_to(boundary) or not target.is_file():
        raise ValueError(f'Image does not exist or escapes its folder: {reference}')
    if target.suffix.lower() not in IMAGE_TYPES:
        raise ValueError(f'Unsupported image type: {reference}')
    return quote(url, safe='/')

class WikiImageProcessor(InlineProcessor):
    def __init__(self, posts_dir, public_dir):
        super().__init__(r'\[\[([^\]\n]+)\]\]')
        self.posts_dir, self.public_dir = posts_dir, public_dir
    def handleMatch(self, match, data):
        parts = match.group(1).split('|', 1)
        path = parts[0].strip()
        alt = parts[1].strip() if len(parts) == 2 else Path(path).stem.replace('-', ' ').replace('_', ' ')
        image = etree.Element('img', {'src': media_path(path, self.posts_dir, self.public_dir), 'alt': alt, 'loading':'lazy', 'decoding':'async'})
        return image, match.start(0), match.end(0)

class WikiImages(Extension):
    def __init__(self, posts_dir, public_dir):
        self.posts_dir, self.public_dir = posts_dir, public_dir
        super().__init__()
    def extendMarkdown(self, md):
        md.inlinePatterns.register(WikiImageProcessor(self.posts_dir, self.public_dir), 'wiki-images', 175)

def sanitize_post_html(body):
    allowed = {'p','div','br','b','strong','i','em','u','h2','h3','h4','ul','ol','li','blockquote','a','img','hr','pre','code','table','thead','tbody','tr','th','td','iframe'}
    soup = BeautifulSoup(body, 'html.parser')
    for tag in list(soup.find_all(['script','style','object','embed','svg','math','form','input','button','textarea'])):
        tag.decompose()
    for tag in list(soup.find_all(True)):
        if tag.name not in allowed:
            tag.unwrap()
            continue
        attrs = {'a':{'href','title','class'},'img':{'src','alt','loading'},'iframe':{'src','title','loading','class'}}.get(tag.name, set())
        for attr in list(tag.attrs):
            if attr not in attrs:
                del tag[attr]
        for attr in ['src','href']:
            if attr in tag.attrs and not re.match(r'^(?:/(?!/)|https?://|mailto:|tel:|#)', tag[attr], re.I):
                del tag[attr]
        if tag.name == 'iframe' and not re.fullmatch(r'/(?:assets|uploads)/[^?#]+\.pdf', tag.get('src', ''), re.I):
            tag.decompose()
    return str(soup)

def load_posts(posts_dir, public_dir):
    posts = []
    seen = set()
    for source in sorted(posts_dir.glob('*.md')):
        if source.name.startswith(('.', '_')):
            continue
        text = source.read_text()
        match = re.match(r'\A---\s*\n(.*?)\n---\s*\n(.*)\Z', text, re.S)
        if not match:
            raise ValueError(f'{source.name}: YAML front matter is required')
        meta = yaml.safe_load(match[1])
        for field in ['title', 'date', 'excerpt']:
            if not meta or field not in meta or not str(meta[field]).strip():
                raise ValueError(f'{source.name}: missing {field}')
        published = date.fromisoformat(str(meta['date']))
        slug = re.sub(r'^\d{4}-\d{2}-\d{2}-', '', source.stem)
        route = str(meta.get('permalink', f'/{published:%Y/%m/%d}/{slug}/'))
        if not re.fullmatch(r'/(?:[a-zA-Z0-9_-]+/)+', route) or route in seen or route in {'/blog/', '/posts/', '/calendar/', '/editor/'}:
            raise ValueError(f'{source.name}: invalid or duplicate permalink {route}')
        seen.add(route)
        body = markdown.markdown(match[2], extensions=['extra', 'sane_lists', WikiImages(posts_dir, public_dir)])
        # A paragraph consisting of a PDF link also gets an accessible document preview.
        soup = BeautifulSoup(body, 'html.parser')
        for paragraph in list(soup.select('p')):
            anchor = paragraph.find('a', recursive=False)
            if not anchor or paragraph.get_text(strip=True) != anchor.get_text(strip=True):
                continue
            href = anchor.get('href', '')
            if href.startswith('/') and urlsplit(href).path.lower().endswith('.pdf'):
                pdf = (public_dir / unquote(urlsplit(href).path).lstrip('/')).resolve()
                if not pdf.is_relative_to(public_dir.resolve()) or not pdf.is_file():
                    raise ValueError(f'{source.name}: missing PDF {href}')
                frame = soup.new_tag('iframe', src=href, title=f'{meta["title"]} — PDF preview', loading='lazy', attrs={'class':'post-document'})
                paragraph.insert_after(frame)
        posts.append({**meta, 'date':published.isoformat(), 'display_date':published.strftime('%B ') + str(published.day) + published.strftime(', %Y'),
                      'url':route, 'body':str(soup), 'source':source.name, 'id':source.stem, 'updatedAt':published.isoformat()+'T00:00:00.000Z'})
    by_id = {post['id']:post for post in posts}
    for source in sorted(posts_dir.glob('*.json')):
        post = json.loads(source.read_text())
        if post.get('id') != source.stem:
            raise ValueError(f'{source.name}: invalid post identity')
        if post.get('unpublished') or post.get('deleted'):
            by_id.pop(source.stem, None)
            continue
        if not isinstance(post.get('body'), str):
            raise ValueError(f'{source.name}: missing body')
        for field in ['title', 'date', 'url', 'updatedAt']:
            if not isinstance(post.get(field), str) or not post[field].strip():
                raise ValueError(f'{source.name}: missing {field}')
        published = date.fromisoformat(post['date'])
        if not re.fullmatch(r'/(?:[a-zA-Z0-9_-]+/)+', post['url']) or not re.match(r'/[0-9]{4}/', post['url']):
            raise ValueError(f'{source.name}: invalid post route')
        post['body'] = sanitize_post_html(post['body'])
        post['author'] = str(post.get('author', 'Arts Angels'))
        post['excerpt'] = str(post.get('excerpt', ''))
        post['source'] = str(post.get('source', source.name))
        post['display_date'] = published.strftime('%B ') + str(published.day) + published.strftime(', %Y')
        by_id[source.stem] = post
    posts = list(by_id.values())
    routes = [post['url'] for post in posts]
    if len(set(routes)) != len(routes):
        raise ValueError('duplicate permalink')
    return sorted(posts, key=lambda p:(p['date'],p['url']), reverse=True)

def listing(posts):
    rows = []
    for i, post in enumerate(posts):
        rows.append(f'''<article class="blog-entry{' is-latest' if i == 0 else ''}">
<time datetime="{post['date']}">{escape(post['display_date'])}</time><div class="blog-entry-content">
<h2><a href="{escape(post['url'], quote=True)}">{escape(post['title'])}</a></h2>
<p>{escape(post['excerpt'])}</p><a class="blog-read" href="{escape(post['url'], quote=True)}" aria-label="Read {escape(post['title'], quote=True)}">Read post <span aria-hidden="true">↗</span></a></div></article>''')
    return '<header class="blog-heading"><h1>Blog</h1></header><div class="blog-entries">' + ''.join(rows) + '</div>'

def article(post, posts):
    others = ''.join(f'<a href="{escape(p["url"], quote=True)}">{escape(p["title"])} <span aria-hidden="true">→</span></a>' for p in posts if p['url'] != post['url'])
    return f'''<article class="post-page"><header class="post-heading"><a class="blog-back" href="/blog/">← All posts</a><time datetime="{post['date']}">{escape(post['display_date'])}</time><h1>{escape(post['title'])}</h1><p class="post-author">By {escape(str(post.get('author', 'Arts Angels')))}</p></header><div class="post-prose">{post['body']}</div><nav class="post-related" aria-label="More posts">{others}</nav></article>'''

def render_shell(template, content, title, description, route, output, source_note):
    soup = BeautifulSoup(template, 'html.parser')
    soup.title.string = title
    for meta in soup.select('meta[property="og:title"],meta[name="twitter:text:title"]'):
        meta['content'] = title
    for meta in soup.select('meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]'):
        meta['content'] = description
    main = soup.select_one('main.blog-page')
    main.clear()
    main.append(Comment(' Generated from ' + source_note + '; edit the Markdown source. '))
    main.append(BeautifulSoup(content, 'html.parser'))
    top = soup.select_one('footer .wp-block-button a')
    if top:
        top['href'] = route + '#wp--skip-link--target'
    target = output / route.lstrip('/') / 'index.html'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(str(soup))

def build(output, posts_dir=None, public_dir=None):
    posts_dir, public_dir = posts_dir or ROOT/'posts', public_dir or ROOT/'public'
    posts = load_posts(posts_dir, public_dir)
    template = (ROOT/'templates/blog.html').read_text()
    for post in posts:
        render_shell(template, article(post,posts), post['title'], post['excerpt'], post['url'], output, 'posts/'+post['source'])
    for route in ['/blog/', '/author/artsangelsnorthshore/', '/category/uncategorized/']:
        render_shell(template, listing(posts), 'Blog — Arts Angels at North Shore', 'News and updates from Arts Angels at North Shore.', route, output, 'posts/*.md')
    # Keep the homepage's existing post previews synchronized with the Markdown metadata.
    homepage = output/'index.html'
    if homepage.exists():
        soup = BeautifulSoup(homepage.read_text(), 'html.parser')
        container = soup.select_one('.wp-block-newspack-blocks-homepage-articles > div')
        sample = container.select_one('article') if container else None
        if sample:
            sample_html = str(sample)
            container.clear()
            for post in posts[:3]:
                preview = BeautifulSoup(sample_html, 'html.parser').article
                link = preview.select_one('h2 a')
                link['href'] = post['url']
                link.string = post['title']
                preview.select_one('.entry-wrapper > p').string = post['excerpt']
                for time in preview.select('time'):
                    time['datetime'] = post['date']
                    time.string = post['display_date']
                author = preview.select_one('.author a')
                if author: author.string = str(post.get('author', 'Arts Angels'))
                if post.get('author') != 'Alissa Palen':
                    avatar = preview.select_one('.avatar')
                    if avatar: avatar.parent.decompose()
                container.append(preview)
        homepage.write_text(str(soup))
    # Relative [[images/...]] references live next to their Markdown sources.
    for source in posts_dir.rglob('*'):
        if source.is_file() and source.suffix.lower() in IMAGE_TYPES and 'drafts' not in source.relative_to(posts_dir).parts:
            target = output/'posts'/source.relative_to(posts_dir)
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(source,target)
    print(f'Rendered {len(posts)} Markdown posts and blog listings')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=ROOT/'public')
    build(parser.parse_args().output)
