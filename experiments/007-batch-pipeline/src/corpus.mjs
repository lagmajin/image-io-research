// Input discovery for experiment 007.
//
// Full mode reuses the Kodak corpus + committed manifest from experiment 006
// (the images themselves live in the git-ignored data/corpus/kodak). Smoke
// mode generates small synthetic source files so CI needs no download.

import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const experimentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(experimentDir, '..', '..');

export const KODAK_DIR = path.join(repoRoot, 'data', 'corpus', 'kodak');
const KODAK_MANIFEST = path.join(
  repoRoot,
  'experiments',
  '006-corpus-codec',
  'manifests',
  'kodak.json',
);

export async function loadKodakInputs() {
  const manifest = JSON.parse(await fsp.readFile(KODAK_MANIFEST, 'utf8'));
  const inputs = [];
  for (const entry of manifest.files) {
    const filePath = path.join(KODAK_DIR, entry.name);
    const buffer = await fsp.readFile(filePath);
    const hash = createHash('sha256').update(buffer).digest('hex');
    if (hash !== entry.sha256) {
      throw new Error(`Corpus hash mismatch for ${entry.name}; re-run scripts/fetch-corpus.mjs --force`);
    }
    inputs.push({ name: entry.name, path: filePath, bytes: buffer.length });
  }
  return inputs;
}

function makePhotoishRGB(width, height, seed) {
  const buffer = Buffer.alloc(width * height * 3);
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
      const i = (y * width + x) * 3;
      buffer[i] = clamp(118 + 104 * gx + 26 * Math.sin(y * 0.021) + noise);
      buffer[i + 1] = clamp(88 + 86 * gy + 22 * Math.sin((x + y) * 0.011) + noise);
      buffer[i + 2] = clamp(150 + 64 * Math.sin((x - y) * 0.008) + 58 * gy + noise);
    }
  }
  return buffer;
}

/** Generate `count` source PNGs on disk and return their input descriptors. */
export async function createSyntheticInputs(directory, count, sharp) {
  await fsp.mkdir(directory, { recursive: true });
  const inputs = [];
  for (let i = 0; i < count; i++) {
    const width = 768;
    const height = 512;
    const raw = makePhotoishRGB(width, height, 20270102 + i * 104729);
    const name = `synthetic-${String(i + 1).padStart(2, '0')}.png`;
    const filePath = path.join(directory, name);
    await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(filePath);
    const stat = await fsp.stat(filePath);
    inputs.push({ name, path: filePath, bytes: stat.size });
  }
  return inputs;
}
