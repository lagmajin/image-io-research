// Objective image quality metrics, dependency-free.
//
// PSNR is computed over raw interleaved RGB byte buffers. Both buffers must
// have identical length (same width/height/channel count).

/**
 * @param {Buffer|Uint8Array} original
 * @param {Buffer|Uint8Array} decoded
 * @returns {{mse:number, psnr:number|null}} psnr is null when identical (lossless).
 */
export function psnrRGB(original, decoded) {
  if (original.length !== decoded.length) {
    throw new Error(`PSNR length mismatch: ${original.length} vs ${decoded.length}`);
  }
  let sumSquared = 0;
  const n = original.length;
  for (let i = 0; i < n; i++) {
    const d = original[i] - decoded[i];
    sumSquared += d * d;
  }
  const mse = sumSquared / n;
  if (mse === 0) return { mse: 0, psnr: null };
  const psnr = 10 * Math.log10((255 * 255) / mse);
  return { mse, psnr };
}

/** Bits per pixel for an encoded byte length and image dimensions. */
export function bitsPerPixel(byteLength, width, height) {
  return (byteLength * 8) / (width * height);
}
