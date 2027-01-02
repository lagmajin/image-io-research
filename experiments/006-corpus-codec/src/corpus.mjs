// Corpus loading for experiment 006.
//
// - Kodak Lossless True Color suite: downloaded on demand by
//   scripts/fetch-corpus.mjs into the git-ignored data/corpus/kodak and
//   verified against the committed manifests/kodak.json.
// - Synthetic fallback: deterministic photoish RGB images so the benchmark
//   (and CI smoke mode) runs without any download.

import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const experimentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(experimentDir, '..', '..');

export const KODAK_DIR = path.join(repoRoot, 'data', 'corpus', 'kodak');
export const KODAK_MANIFEST = path.join(experimentDir, 'manifests', 'kodak.json');

export async function verifyKodakFiles() {
  let manifest;
  try {
    manifest = JSON.parse(await fsp.readFile(KODAK_MANIFEST, 'utf8'));
  } catch {
    throw new Error(
      `Kodak manifest not found at ${KODAK_MANIFEST}. Run: node scripts/fetch-corpus.mjs --update-manifest`,
    );
  }

  const records = [];
  for (const entry of manifest.files) {
    const filePath = path.join(KODAK_DIR, entry.name);
    const buffer = await fsp.readFile(filePath);
    const hash = createHash('sha256').update(buffer).digest('hex');
    if (hash !== entry.sha256) {
      throw new Error(
        `SHA-256 mismatch for ${entry.name}. Re-run: node scripts/fetch-corpus.mjs --force`,
      );
    }
    records.push({
      name: entry.name,
      path: filePath,
      width: entry.width,
      height: entry.height,
      sourceBytes: buffer.length,
      sha256: hash,
    });
  }
  return { manifest, records };
}

/**
 * Load and decode every Kodak PNG to raw 3-channel RGB.
 * Requires a `sharp` instance passed in by the caller.
 */
export async function loadKodakImages(sharp) {
  const { manifest, records } = await verifyKodakFiles();
  const images = [];
  for (const record of records) {
    const { data, info } = await sharp(record.path)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.width !== record.width || info.height !== record.height || info.channels !== 3) {
      throw new Error(
        `Unexpected decode for ${record.name}: ${info.width}x${info.height}, channels=${info.channels}`,
      );
    }
    images.push({
      name: record.name,
      width: record.width,
      height: record.height,
      raw: data,
      sourceBytes: record.sourceBytes,
    });
  }
  return { source: 'kodak', manifest, images };
}

// Deterministic photoish RGB generator (same family as experiment 002).
function makePhotoishRGB(width, height, seed) {
  const channels = 3;
  const buffer = Buffer.alloc(width * height * channels);
  let state = seed >>> 0;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

  for (let y = 0; y < height; y++) {
    const gy = y / height;
    for (let x = 0; x < width; x++) {
      const gx = x / width;
      const noise = (random() - 0.5) * 22;
      const i = (y * width + x) * channels;
      buffer[i] = clamp(118 + 104 * gx + 26 * Math.sin(y * 0.021) + noise);
      buffer[i + 1] = clamp(88 + 86 * gy + 22 * Math.sin((x + y) * 0.011) + noise);
      buffer[i + 2] = clamp(150 + 64 * Math.sin((x - y) * 0.008) + 58 * gy + noise);
    }
  }
  return buffer;
}

/** Generate `count` synthetic 768x512 RGB images (CI-smoke friendly). */
export function loadSyntheticImages(count = 2) {
  const images = [];
  for (let i = 0; i < count; i++) {
    const width = 768;
    const height = 512;
    images.push({
      name: `synthetic-${String(i + 1).padStart(2, '0')}.png`,
      width,
      height,
      raw: makePhotoishRGB(width, height, 20260101 + i * 7919),
      sourceBytes: null,
    });
  }
  return { source: 'synthetic', manifest: null, images };
}
