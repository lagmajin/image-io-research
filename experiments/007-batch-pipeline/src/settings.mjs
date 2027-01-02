// Codec setting descriptors shared by the main benchmark and worker threads.
// Descriptors are plain structured-cloneable objects (no functions) so they
// can be posted to workers; applySetting reconstructs the sharp call.

export const SETTINGS = {
  'jpeg-q75': { format: 'jpeg', quality: 75, chromaSubsampling: '4:2:0' },
  'avif-q55-e4': { format: 'avif', quality: 55, effort: 4 },
};

export const SETTING_ORDER = ['jpeg-q75', 'avif-q55-e4'];

export function extensionFor(setting) {
  if (setting.format === 'jpeg') return 'jpg';
  return setting.format;
}

export function applySetting(image, setting) {
  switch (setting.format) {
    case 'jpeg':
      return image.jpeg({
        quality: setting.quality,
        chromaSubsampling: setting.chromaSubsampling ?? '4:2:0',
        mozjpeg: Boolean(setting.mozjpeg),
      });
    case 'webp':
      return image.webp({ quality: setting.quality });
    case 'avif':
      return image.avif({ quality: setting.quality, effort: setting.effort ?? 4 });
    case 'png':
      return image.png({ compressionLevel: setting.compressionLevel ?? 6 });
    default:
      throw new Error(`Unsupported format: ${setting.format}`);
  }
}
