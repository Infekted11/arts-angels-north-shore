import {GALLERY_PHOTO_BYTES} from './gallery-limits.js';

export const GALLERY_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,.heic,.heif';
const standardTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const isHeic = file => /^image\/hei[cf](?:-sequence)?$/i.test(file.type) || /\.hei[cf]$/i.test(file.name);

export async function prepareGalleryImage(file, onConvert = () => {}) {
  if (file.size < 1 || file.size > GALLERY_PHOTO_BYTES || (!isHeic(file) && !standardTypes.includes(file.type))) {
    throw new Error('Choose PNG, JPEG, GIF, WebP, HEIC or HEIF photos of 20 MB or smaller each.');
  }
  if (isHeic(file)) {
    onConvert(file.name);
    try {
      // Load the decoder only for HEIC uploads, relative to the built editor bundle.
      const decoderURL = new URL('./editor-heic.js', import.meta.url).href;
      const {heicTo} = await import(decoderURL);
      const jpeg = await heicTo({blob: file, type: 'image/jpeg', quality: 0.9});
      file = new File([jpeg], file.name.replace(/\.(heic|heif)$/i, '') + '.jpg', {type: 'image/jpeg', lastModified: file.lastModified});
    } catch {
      throw new Error(`${file.name} could not be converted. Try exporting it as a JPEG and uploading again.`);
    }
    if (file.size > GALLERY_PHOTO_BYTES) throw new Error(`${file.name} is larger than 20 MB after conversion. Choose a smaller photo.`);
  }
  const preview = URL.createObjectURL(file), image = new Image();
  try {
    image.src = preview;
    await image.decode();
  } catch {
    throw new Error(`${file.name} could not be opened as an image.`);
  } finally {
    URL.revokeObjectURL(preview);
  }
  return file;
}
