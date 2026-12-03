"""Write the public post catalog; encrypted drafts are never included."""
import json
from build_blog import ROOT, load_posts

def build_editor(output, posts_dir=None):
    target = output/'editor'/'posts.json'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(load_posts(posts_dir or ROOT/'posts', ROOT/'public'), ensure_ascii=False, indent=2))

if __name__ == '__main__':
    build_editor(ROOT/'public')
