"""Fetch only published content. Never fall back to stale posts after a sync failure."""
import base64
import json
import re
import shutil
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]

def sync(endpoint, public_key, destination):
    destination = Path(destination)
    headers = {'apikey': public_key, 'Authorization': 'Bearer ' + public_key}
    def get(path):
        with urlopen(Request(endpoint + path, headers=headers), timeout=60) as response:
            return response.read()
    catalog = json.loads(get('/published'))
    # Stage the entire snapshot before replacing the previous one.
    staging = destination.with_name(destination.name + '-staging')
    if staging.exists():
        shutil.rmtree(staging)
    (staging/'posts').mkdir(parents=True)
    try:
        for post in catalog['posts']:
            if not re.fullmatch(r'[a-zA-Z0-9_-]{1,160}', post['id']):
                raise ValueError('Invalid post ID from Supabase')
            (staging/'posts'/f"{post['id']}.json").write_text(json.dumps(post, ensure_ascii=False))
        for asset in catalog['assets']:
            path = asset['path']
            if not re.fullmatch(r'uploads/[a-zA-Z0-9_-]{1,160}/[a-f0-9-]{36}\.(?:png|jpg|jpeg|gif|webp|pdf|txt|docx)', path):
                raise ValueError('Invalid attachment path from Supabase')
            target = staging/'public'/path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(get('/asset/'+path))
        if destination.exists():
            shutil.rmtree(destination)
        staging.rename(destination)
    except Exception:
        shutil.rmtree(staging)
        raise

if __name__ == '__main__':
    config = (ROOT/'public/editor-api.js').read_text()
    endpoint = re.search(r"EDITOR_API='([^']+)'", config)[1]
    key = re.search(r"EDITOR_PUBLIC_KEY='([^']+)'", config)[1]
    sync(endpoint, key, ROOT/'.supabase-content')
    print('Synced published posts and attachments from Supabase.')
