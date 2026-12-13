"""Publish only public Instagram media; credentials stay in Actions secrets."""
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from urllib.error import HTTPError

ACCOUNT = 'artsangelsatnorthshore'
OUTPUT = Path(__file__).resolve().parents[1] / 'public/instagram-feed.json'


def api(path, token, **params):
    request = Request('https://graph.instagram.com/v27.0/' + path + '?' + urlencode(params),
                      headers={'Authorization': 'Bearer ' + token})
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def normalize(rows):
    posts = []
    seen = set()
    for row in sorted(rows, key=lambda item: item.get('timestamp', ''), reverse=True):
        image = row.get('thumbnail_url') if row.get('media_type') == 'VIDEO' else row.get('media_url')
        link = row.get('permalink', '')
        if not image or urlsplit(image).scheme != 'https':
            continue
        parsed = urlsplit(link)
        if parsed.scheme != 'https' or parsed.hostname not in ('www.instagram.com', 'instagram.com'):
            continue
        if row['id'] in seen:
            continue
        seen.add(row['id'])
        posts.append({'id': row['id'], 'url': link, 'image': image,
                      'caption': row.get('caption', ''), 'timestamp': row.get('timestamp', ''),
                      'type': row.get('media_type', 'IMAGE')})
    return posts[:9]


def sync(token, output=OUTPUT):
    profile = api('me', token, fields='user_id,username')
    if 'data' in profile:
        profile = profile['data'][0]
    if profile.get('username', '').lower() != ACCOUNT:
        raise ValueError('Connected Instagram account does not match the site account')
    rows = []
    after = None
    for _ in range(5):
        params = {'limit': 25, 'fields': 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp'}
        if after:
            params['after'] = after
        media = api(str(profile['user_id']) + '/media', token, **params)
        rows.extend(media['data'])
        if len(normalize(rows)) >= 9 or not media.get('paging', {}).get('next'):
            break
        cursor = media.get('paging', {}).get('cursors', {}).get('after')
        if not cursor or cursor == after:
            break
        after = cursor
    posts = normalize(rows)
    if rows and not posts:
        raise ValueError('Instagram returned no usable previews')
    data = {'username': ACCOUNT, 'updatedAt': datetime.now(timezone.utc).isoformat(), 'posts': posts}
    temporary = output.with_suffix('.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output)
    print(f'Updated {len(posts)} Instagram posts')


if __name__ == '__main__':
    token = os.environ.get('INSTAGRAM_ACCESS_TOKEN', '')
    if not token:
        print('::warning::Add INSTAGRAM_ACCESS_TOKEN to connect the Instagram feed; keeping saved posts.')
    else:
        try:
            sync(token)
        except HTTPError as error:
            # Log only numeric API diagnostics; messages/URLs may contain credentials.
            try:
                details = json.load(error).get('error', {})
            except Exception:
                details = {}
            code = details.get('code')
            subcode = details.get('error_subcode')
            print(f'::warning::Instagram API HTTP {error.code}; code {code if isinstance(code, int) else 0}; subcode {subcode if isinstance(subcode, int) else 0}. Keeping saved posts.')
        except ValueError:
            print('::warning::Instagram account or media validation failed; check the connected account matches artsangelsatnorthshore.')
        except Exception:
            # Do not print HTTP errors or request objects that may contain credentials.
            print('::warning::Instagram sync failed; keeping saved posts. Check account access and token expiry.')
