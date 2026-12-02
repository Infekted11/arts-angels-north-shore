"""Prepare the static site for GitHub Pages' repository subpath."""
import argparse
import hashlib
from pathlib import Path
import re
import shutil
from build_blog import build as build_blog

parser = argparse.ArgumentParser()
parser.add_argument('--base-path', default='/arts-angels-north-shore')
parser.add_argument('--output', default='_site')
args = parser.parse_args()
base = '/' + args.base_path.strip('/') if args.base_path.strip('/') else ''
source = Path(__file__).resolve().parents[1] / 'public'
output = Path(args.output)
shutil.copytree(source, output, dirs_exist_ok=True)
build_blog(output)
for path in output.rglob('*'):
    if path.suffix not in {'.html', '.css'}:
        continue
    content = path.read_text()
    # Version mutable root-level assets so browser/CDN caches cannot mix releases.
    if path.suffix == '.html':
        def version_asset(match):
            asset = source / match[2].lstrip('/')
            if not asset.is_file():
                return match[0]
            digest = hashlib.sha256(asset.read_bytes()).hexdigest()[:12]
            return match[1] + match[2] + '?v=' + digest + match[3]
        content = re.sub(r'''((?:href|src)=["'])(/[^/"'?#]+\.(?:js|css))(["'])''', version_asset, content)
    # HTML URL attributes, inline CSS, stylesheet URLs and social image metadata.
    content = re.sub(r'''((?:href|src|poster|content)=["'])/(?!/)''', lambda m: m[1] + base + '/', content)
    content = re.sub(r'''(url\(\s*["']?)/(?!/)''', lambda m: m[1] + base + '/', content)
    path.write_text(content)
(output / '.nojekyll').touch()
print(f'Prepared {output} for {base or "/"}')
