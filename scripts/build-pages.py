"""Prepare the static site for GitHub Pages' repository subpath."""
import argparse
from pathlib import Path
import re
import shutil

parser = argparse.ArgumentParser()
parser.add_argument('--base-path', default='/arts-angels-north-shore')
parser.add_argument('--output', default='_site')
args = parser.parse_args()
base = '/' + args.base_path.strip('/') if args.base_path.strip('/') else ''
source = Path(__file__).resolve().parents[1] / 'public'
output = Path(args.output)
shutil.copytree(source, output, dirs_exist_ok=True)
for path in output.rglob('*'):
    if path.suffix not in {'.html', '.css'}:
        continue
    content = path.read_text()
    # HTML URL attributes, inline CSS, stylesheet URLs and social image metadata.
    content = re.sub(r'''((?:href|src|poster|content)=["'])/(?!/)''', lambda m: m[1] + base + '/', content)
    content = re.sub(r'''(url\(\s*["']?)/(?!/)''', lambda m: m[1] + base + '/', content)
    path.write_text(content)
(output / '.nojekyll').touch()
print(f'Prepared {output} for {base or "/"}')
