"""Prepare the static site for GitHub Pages' repository subpath."""
import argparse
import hashlib
from pathlib import Path
import re
import shutil
from build_blog import build as build_blog
from build_editor import build_editor
from build_gallery import build_gallery

parser = argparse.ArgumentParser()
parser.add_argument('--base-path', default='/arts-angels-north-shore')
parser.add_argument('--output', default='_site')
args = parser.parse_args()
base = '/' + args.base_path.strip('/') if args.base_path.strip('/') else ''
source = Path(__file__).resolve().parents[1] / 'public'
output = Path(args.output)
# Start clean so deleted files cannot survive a repeated deployment build.
if not (output.name == '_site' or output.name.startswith(('site-', 'test-'))):
    raise ValueError('Use an output folder named _site, site-* or test-*')
if output.resolve() == source.resolve() or output.resolve() in source.resolve().parents:
    raise ValueError('Output must not replace the source directory')
if output.exists():
    shutil.rmtree(output)
shutil.copytree(source, output)
# Old article snapshots are rebuilt only from current posts.
for directory in output.iterdir():
    if directory.is_dir() and re.fullmatch(r'[0-9]{4}', directory.name):
        shutil.rmtree(directory)
build_blog(output)
build_editor(output)
build_gallery(output)
# Version the editor's module imports as well as its HTML entry point.
# The encrypted workspace always loads fresh, so its scripts must stay in sync.
login_script = output/'editor-login.js'
login = login_script.read_text()
for name in ['editor-crypto.js', 'editor-api.js', 'editor-app.js']:
    digest = hashlib.sha256((output/name).read_bytes()).hexdigest()[:12]
    login = login.replace('./'+name+"'", './'+name+'?v='+digest+"'")
login_script.write_text(login)
for path in output.rglob('*'):
    if path.suffix not in {'.html', '.css'}:
        continue
    content = path.read_text()
    # Add analytics after page generation so new articles and galleries inherit it.
    # The private editor must never load the tracking script.
    if path.suffix == '.html' and 'editor' not in path.relative_to(output).parts:
        content = content.replace('</head>', '<script defer src="/analytics.js"></script></head>')
        content = content.replace(
            '<p class="wp-block-paragraph">Our website may use cookies or similar technologies to improve user experience and understand how visitors use our website.</p>\n'
            '<p class="wp-block-paragraph">These tools help us improve the website but do not identify individual visitors unless information is voluntarily provided.</p>',
            '<p class="wp-block-paragraph">We use Microsoft Clarity to understand how visitors use our website through page views, clicks, scrolling, heatmaps, and session replays. Clarity uses cookies and similar technologies, and website usage data is collected by Arts Angels and Microsoft to help improve the site.</p>\n'
            '<p class="wp-block-paragraph">For details about how Microsoft collects and uses this data, see the <a href="https://www.microsoft.com/privacy/privacystatement">Microsoft Privacy Statement</a>.</p>'
        )
    # Version mutable root-level assets so browser/CDN caches cannot mix releases.
    if path.suffix == '.html':
        def version_asset(match):
            asset = output / match[2].lstrip('/')
            if not asset.is_file():
                return match[0]
            digest = hashlib.sha256(asset.read_bytes()).hexdigest()[:12]
            return match[1] + match[2] + '?v=' + digest + match[3]
        content = re.sub(r'''((?:href|src)=["'])(/[^/"'?#]+\.(?:js|css))(["'])''', version_asset, content)
    # HTML URL attributes, inline CSS, stylesheet URLs and social image metadata.
    content = re.sub(r'''((?:href|src|data-preview-src|poster|content)=["'])/(?!/)''', lambda m: m[1] + base + '/', content)
    content = re.sub(r'''(srcset=["'])([^"']+)(["'])''', lambda m: m[1] + re.sub(r'(^|,\s*)/(?!/)', lambda url: url[1] + base + '/', m[2]) + m[3], content)
    content = re.sub(r'''(url\(\s*["']?)/(?!/)''', lambda m: m[1] + base + '/', content)
    path.write_text(content)
(output / '.nojekyll').touch()
print(f'Prepared {output} for {base or "/"}')
