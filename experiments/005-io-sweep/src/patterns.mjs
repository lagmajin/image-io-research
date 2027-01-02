// Deterministic synthetic byte patterns for IO/compression benchmarks.
//
// Real image corpora are added in later experiments; these patterns let the
// IO harness run anywhere with zero data downloads and byte-identical inputs.
// They are NOT representative of real photo compressibility — results here
// characterize the IO and compression plumbing, not image codecs.

export const PATTERNS = ['zero', 'solid', 'gradient', 'mixed', 'noise'];

// mulberry32 — tiny deterministic PRNG. Returns uint32.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0);
  };
}

function fillNoiseWords(target, seed) {
  // DataView works regardless of the view's byteOffset alignment.
  const view = new DataView(target.buffer, target.byteOffset, target.byteLength);
  const next = mulberry32(seed);
  const wordCount = Math.floor(target.byteLength / 4);
  for (let i = 0; i < wordCount; i++) view.setUint32(i * 4, next(), true);
  // Tail bytes (length not divisible by 4).
  for (let i = wordCount * 4; i < target.byteLength; i++) target[i] = next() & 0xff;
}

function fillGradient(target) {
  // Smooth-ish diagonal gradient with a little high-frequency detail.
  for (let i = 0; i < target.length; i++) {
    target[i] = (i + ((i / 256) | 0) + ((i / 65536) | 0) * 37) & 0xff;
  }
}

/**
 * Create a Buffer of exactly `sizeBytes` with the requested pattern.
 * @param {number} sizeBytes
 * @param {'zero'|'solid'|'gradient'|'mixed'|'noise'} pattern
 * @param {number} [seed]
 */
export function makeBuffer(sizeBytes, pattern = 'mixed', seed = 0x9e3779b9) {
  if (!PATTERNS.includes(pattern)) {
    throw new Error(`Unknown pattern "${pattern}". Valid: ${PATTERNS.join(', ')}`);
  }
  const buffer = Buffer.alloc(sizeBytes);

  switch (pattern) {
    case 'zero':
      // Buffer.alloc is already zero-filled.
      break;
    case 'solid':
      buffer.fill(0x7f);
      break;
    case 'gradient':
      fillGradient(buffer);
      break;
    case 'noise':
      fillNoiseWords(buffer, seed);
      break;
    case 'mixed': {
      // Start from a gradient, then overwrite deterministic 64 KiB blocks
      // with noise. This gives a moderately compressible, image-ish mix.
      fillGradient(buffer);
      const next = mulberry32(seed);
      const blockSize = 64 * 1024;
      const blockCount = Math.ceil(sizeBytes / blockSize);
      for (let block = 0; block < blockCount; block++) {
        // ~40% of blocks are noise.
        if (next() / 0xffffffff < 0.4) {
          const start = block * blockSize;
          const end = Math.min(start + blockSize, sizeBytes);
          fillNoiseWords(buffer.subarray(start, end), seed + block);
        }
      }
      break;
    }
  }

  return buffer;
}
