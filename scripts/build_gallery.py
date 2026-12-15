"""Render published gallery photos. Private gallery drafts are never read."""
import json
import re
from urllib.parse import urlparse, parse_qs, quote
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from bs4 import BeautifulSoup
from gallery_images import image_attributes


def build_gallery(output):
    output = Path(output)
    value = json.loads((output/'gallery/photos.json').read_text())
    if value.get('version') != 1 or not isinstance(value.get('photos'), list) or len(value['photos']) > 200:
        raise ValueError('Invalid gallery')
    page = output/'gallery/index.html'
    soup = BeautifulSoup(page.read_text(), 'html.parser')
    collection = soup.select_one('.gallery-collection, .gallery-grid')
    collection['class'] = ['gallery-collection', 'gallery-grid']
    collection.clear()
    categories = value.get('categories', [])
    if not isinstance(categories, list) or len(categories) > 100:
        raise ValueError('Invalid gallery categories')
    category_ids, names = set(), set()
    for category in categories:
        if not isinstance(category, dict) or ('parentId' in category and not isinstance(category['parentId'], str)):
            raise ValueError('Invalid gallery category')
        identity, name = category.get('id'), category.get('name')
        scope = (category.get('parentId'), name.strip().lower() if isinstance(name, str) else '')
        if not isinstance(identity, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', identity) or identity in category_ids or not isinstance(name, str) or not name.strip() or len(name) > 80 or scope in names:
            raise ValueError('Invalid gallery category')
        keys = category.get('eventKeys', [])
        order = category.get('photoAddedOrder')
        if order is not None and (type(order) is not int or not 1 <= order <= 9007199254740991):
            raise ValueError('Invalid category upload order')
        if not isinstance(keys, list) or len(keys) > 100 or any(not isinstance(key, str) or not re.fullmatch(r'[\w-]{1,2048}', key, re.ASCII) for key in keys) or len(set(keys)) != len(keys):
            raise ValueError('Invalid calendar event association')
        category_ids.add(identity)
        names.add(scope)
    by_id = {category['id']: category for category in categories}
    for category in categories:
        if 'parentId' in category:
            parent = by_id.get(category['parentId'])
            if not parent or 'parentId' in parent or parent is category:
                raise ValueError('Subcategories must belong to a top-level category')
    def label(category):
        parent = by_id.get(category.get('parentId'))
        return (parent['name']+' > ' if parent else '')+category['name']
    category_names = {category['id']: label(category) for category in categories}
    seen = set()
    figures = []
    for index, photo in enumerate(value['photos']):
        identity, src, alt = photo.get('id'), photo.get('src'), photo.get('alt')
        if not isinstance(identity, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', identity) or identity in seen:
            raise ValueError('Invalid gallery photo identity')
        seen.add(identity)
        if not isinstance(src, str) or not re.fullmatch(r'/(?:assets/[A-Za-z0-9_-]+|uploads/gallery/[a-f0-9-]{36})\.(?:png|jpe?g|gif|webp)', src):
            raise ValueError('Invalid gallery image path')
        if not isinstance(alt, str) or not alt.strip() or len(alt) > 500:
            raise ValueError('Invalid gallery photo description')
        if 'categoryId' in photo and photo['categoryId'] not in category_ids:
            raise ValueError('Gallery photo refers to a missing category')
        figure = soup.new_tag('figure', attrs={'class': 'tiled-gallery__item', 'data-category-id': photo.get('categoryId', '')})
        figure.append(soup.new_tag('img', alt=alt, loading='lazy', decoding='async', role='button', tabindex='0', attrs={**image_attributes(output, src), 'data-category': category_names.get(photo.get('categoryId'), 'Uncategorized'), 'aria-haspopup': 'dialog', 'aria-label': 'Enlarge photo: '+alt}))
        figure['id'] = 'photo-' + identity
        figures.append((photo.get('categoryId'), figure))
    # The editor appends uploads, independently of category display order.
    home = output/'index.html'
    if home.exists():
        homepage = BeautifulSoup(home.read_text(), 'html.parser')
        recent = homepage.select_one('.recent-photos')
        if recent and figures:
            del recent['hidden']
            grid = recent.select_one('.recent-grid')
            grid.clear()
            for _, figure in reversed(figures[-3:]):
                link = homepage.new_tag('a', href='/gallery/#'+figure['id'])
                image = homepage.new_tag('img', attrs=dict(figure.img.attrs))
                for key in ('role', 'tabindex', 'aria-haspopup', 'aria-label'):
                    image.attrs.pop(key, None)
                link.append(image)
                grid.append(link)
            home.write_text(str(homepage))
    # Newest categories appear first; existing unassigned photos stay visible.
    groups = []
    for category in reversed(categories):
        if 'parentId' not in category:
            groups.append(category['id'])
            groups.extend(child['id'] for child in reversed(categories) if child.get('parentId') == category['id'])
    # Upload activity promotes an individual category, never its descendants.
    groups.sort(key=lambda identity: -by_id[identity].get('photoAddedOrder', 0))
    groups.append(None)
    for identity in groups:
        for category_id, figure in figures:
            if category_id == identity:
                collection.append(figure)
    if not value['photos']:
        paragraph = soup.new_tag('p')
        paragraph.string = 'No photos yet.'
        collection.append(paragraph)
    # Categories can reorder photos; prioritize the first rendered tile only.
    first = collection.select_one('img')
    if first:
        first['loading'] = 'eager'
    # Render navigation from the published catalog only. Drafts are never read.
    for old in soup.select('[data-gallery-navigation], #gallery-view-data, script[data-gallery-script], .gallery-heading .gallery-search-open'):
        old.decompose()
    navigation = soup.new_tag('div', attrs={'data-gallery-navigation': ''})
    crumb = soup.new_tag('nav', attrs={'class': 'gallery-breadcrumbs', 'aria-label': 'Gallery breadcrumb'})
    back = soup.new_tag('a', href='./')
    back.string = 'All photos'
    crumb.append(back)
    current = soup.new_tag('span', attrs={'data-gallery-current': '', 'aria-current': 'page'})
    crumb.append(current)
    navigation.append(crumb)
    search = soup.new_tag('button', type='button', attrs={'class': 'gallery-search-open', 'aria-haspopup': 'dialog', 'aria-label': 'Search gallery', 'title': 'Search gallery'})
    icon = soup.new_tag('svg', attrs={'viewBox': '0 0 24 24', 'width': '26', 'height': '26', 'fill': 'none', 'stroke': 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'aria-hidden': 'true'})
    icon.append(soup.new_tag('circle', attrs={'cx': '10.5', 'cy': '10.5', 'r': '6.5'}))
    icon.append(soup.new_tag('path', attrs={'d': 'm16 16 4.5 4.5'}))
    search.append(icon)
    soup.select_one('.gallery-heading h1').insert_after(search)
    status = soup.new_tag('p', attrs={'class': 'gallery-view-status', 'role': 'status'})
    navigation.append(status)
    collection.insert_before(navigation)
    available = {}
    calendar_file = output/'calendar-events.json'
    if calendar_file.is_file():
        for event in json.loads(calendar_file.read_text()).get('events', []):
            url = urlparse(event.get('url', ''))
            key = parse_qs(url.query).get('eid', [''])[0]
            if url.netloc == 'calendar.google.com' and re.fullmatch(r'[\w-]{1,2048}', key, re.ASCII):
                available[key] = event
    def event_label(event):
        start = event.get('start', '')
        if len(start) == 10 or event.get('allDay'):
            when = start[:10]+' · All day'
        else:
            try:
                when = datetime.fromisoformat(start).astimezone(ZoneInfo('America/New_York')).strftime('%b %d, %Y · %I:%M %p Eastern')
            except ValueError:
                when = start
        return event.get('title', 'View event')+' · '+when
    views, destinations = [], []
    for category in categories:
        included = {category['id']} | {child['id'] for child in categories if child.get('parentId') == category['id']}
        has_photos = any(photo.get('categoryId') in included for photo in value['photos'])
        links = [{'href': '../calendar/?event='+quote(key, safe=''), 'name': event_label(available[key])} for key in category.get('eventKeys', []) if key in available]
        views.append({'id': category['id'], 'name': category['name'], 'parentId': category.get('parentId'), 'eventLinks': links})
        if has_photos:
            destinations.append({'id': category['id'], 'name': label(category), 'href': 'gallery/#gallery-category-'+category['id'], 'eventKeys': category.get('eventKeys', [])})
    # Relative paths in JSON resolve from site root, including Pages subpaths.
    (output/'gallery/links.json').write_text(json.dumps({'version': 1, 'destinations': destinations}, ensure_ascii=False))
    data = soup.new_tag('script', type='application/json', id='gallery-view-data')
    data.string = json.dumps(views, ensure_ascii=False).replace('<', '\\u003c')
    collection.insert_after(data)
    script = soup.new_tag('script', src='/gallery-view.js', defer='', attrs={'data-gallery-script': ''})
    data.insert_after(script)
    page.write_text(str(soup))
