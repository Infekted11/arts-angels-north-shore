"""Render published gallery photos. Private gallery drafts are never read."""
import json
import re
from pathlib import Path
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
    collection['class'] = ['gallery-collection']
    collection.clear()
    categories = value.get('categories', [])
    if not isinstance(categories, list) or len(categories) > 100:
        raise ValueError('Invalid gallery categories')
    category_ids, names = set(), set()
    for category in categories:
        identity, name = category.get('id'), category.get('name')
        if not isinstance(identity, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', identity) or identity in category_ids or not isinstance(name, str) or not name.strip() or len(name) > 80 or name.strip().lower() in names:
            raise ValueError('Invalid gallery category')
        category_ids.add(identity)
        names.add(name.strip().lower())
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
        figure = soup.new_tag('figure', attrs={'class': 'tiled-gallery__item'})
        figure.append(soup.new_tag('img', alt=alt, loading='lazy', decoding='async', role='button', tabindex='0', attrs={**image_attributes(output, src), 'aria-haspopup': 'dialog', 'aria-label': 'Enlarge photo: '+alt}))
        figures.append((photo.get('categoryId'), figure))
    # Newest categories appear first; existing unassigned photos stay visible.
    groups = [(category['id'], category['name']) for category in reversed(categories)] + [(None, 'Uncategorized' if categories else None)]
    for identity, name in groups:
        photos = [figure for category_id, figure in figures if category_id == identity]
        if not photos:
            continue
        section = soup.new_tag('section', attrs={'class': 'gallery-category'})
        if name:
            heading = soup.new_tag('h2', id='gallery-category-'+(identity or 'uncategorized'))
            heading.string = name
            section['aria-labelledby'] = heading['id']
            section.append(heading)
        grid = soup.new_tag('div', attrs={'class': 'gallery-grid'})
        for figure in photos:
            grid.append(figure)
        section.append(grid)
        collection.append(section)
    if not value['photos']:
        paragraph = soup.new_tag('p')
        paragraph.string = 'No photos yet.'
        collection.append(paragraph)
    # Categories can reorder photos; prioritize the first rendered tile only.
    first = collection.select_one('img')
    if first:
        first['loading'] = 'eager'
    page.write_text(str(soup))
