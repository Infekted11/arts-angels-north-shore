"""Build disposable gallery derivatives from published originals only."""
import hashlib
import warnings
from pathlib import Path
from PIL import Image, ImageOps, UnidentifiedImageError

# Matches gallery.css: 24px mobile padding; 32px otherwise; 20px gaps.
TILE_SIZES = '(max-width: 599px) calc(100vw - 48px), (max-width: 800px) calc((100vw - 84px) / 2), (max-width: 1100px) calc((100vw - 104px) / 3), 332px'
PLACEHOLDER = '/gallery/image-unavailable.svg'


def image_attributes(output, src):
    original = output / src.lstrip('/')
    if not original.is_file():
        warnings.warn(f'Missing gallery image: {src}; using placeholder')
        return {'src': PLACEHOLDER, 'width': 640, 'height': 480}
    try:
        with Image.open(original) as opened:
            # Keep animated GIF, WebP and APNG intact rather than flattening them.
            if getattr(opened, 'is_animated', False):
                return {'src': src, 'width': opened.width, 'height': opened.height}
            image = ImageOps.exif_transpose(opened)
            width, height = image.size
            if image.mode not in ('RGB', 'RGBA'):
                image = image.convert('RGBA' if 'transparency' in image.info else 'RGB')
            digest = hashlib.sha256(original.read_bytes() + b'gallery-webp-v1-78-84').hexdigest()[:20]
            directory = output / 'gallery/optimized'
            directory.mkdir(parents=True, exist_ok=True)
            variants = {}
            for target in sorted({min(width, size) for size in (320, 640, 1920)}):
                variant = image.resize((target, max(1, round(height * target / width))), Image.Resampling.LANCZOS)
                path = directory / f'{digest}-{target}.webp'
                variant.save(path, 'WEBP', quality=84 if target > 640 else 78, method=6)
                variants[target] = '/' + str(path.relative_to(output))
            tiles = [(size, path) for size, path in variants.items() if size <= 640]
            return {'src': tiles[-1][1], 'srcset': ', '.join(f'{path} {size}w' for size, path in tiles),
                    'sizes': TILE_SIZES, 'width': width, 'height': height,
                    'data-preview-src': variants[max(variants)]}
    except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError) as error:
        warnings.warn(f'Cannot optimize gallery image {src}: {error}; retaining original')
        return {'src': src}
