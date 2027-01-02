#!/usr/bin/env node
// Fetch the Kodak Lossless True Color Image Suite (24 PNG images) on demand.
//
// The images are NOT committed to git (see data/README.md). This script:
//   1. downloads kodim01.png .. kodim24.png into data/corpus/kodak,
//   2. validates PNG signature + IHDR dimensions,
//   3. computes SHA-256 hashes,
//   4. verifies against the committed manifest
//      (experiments/006-corpus-codec/manifests/kodak.json) when present,
//   5. can (re)write that manifest with --update-manifest.
//
// Sources are tried in order per file (canonical site, then a GitHub mirror).
//
// Usage:
//   node scripts/fetch-corpus.mjs [--update-manifest] [--force] [--concurrency 4]

import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET_DIR = path.join(REPO_ROOT, 'data', 'corpus', 'kodak');
const MANIFEST_PATH = path.join(
  REPO_ROOT,
  'experiments',
  '006-corpus-codec',
  'manifests',
  'kodak.json',
);

const FILE_COUNT = 24;

// index is 1..24.
const SOURCES = [
  {
    id: 'r0k-canonical',
    urlFor: (i) => `https://r0k.us/graphics/kodak/kodak/kodim${String(i).padStart(2, '0')}.png`,
  },
  {
    id: 'github-mbakrali-mirror',
    urlFor: (i) =>
      `https://raw.githubusercontent.com/MohamedBakrAli/Kodak-Lossless-True-Color-Image-Suite/master/PhotoCD_PCD0992/${String(i).padStart(2, '0')}.png`,
  },
];

function parseArgs(argv) {
  const args = { updateManifest: false, force: false, concurrency: 4 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--update-manifest') args.updateManifest = true;
    else if (a === '--force') args.force = true;
    else if (a === '--concurrency') args.concurrency = Number(argv[++i]);
    else if (a === '--help' || a === '-h') {
      process.stdout.write('Usage: node scripts/fetch-corpus.mjs [--update-manifest] [--force] [--concurrency N]\n');
      process.exit(0);
    } else throw new Error(`Unknown argument: ${a}`);
  }
  if (!Number.isInteger(args.concurrency) || args.concurrency < 1) throw new Error('bad --concurrency');
  return args;
}

function pngDimensions(buffer) {
  // PNG layout: 8-byte signature, then IHDR chunk: length(4) + "IHDR"(4) + width(4) + height(4).
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature)) {
    throw new Error('not a valid PNG (bad signature)');
  }
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') throw new Error('first chunk is not IHDR');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function downloadOne(index) {
  const name = `kodim${String(index).padStart(2, '0')}.png`;
  let lastError = null;
  for (const source of SOURCES) {
    const url = source.urlFor(index);
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      const { width, height } = pngDimensions(buffer);
      return { name, buffer, width, height, source: source.id, url };
    } catch (error) {
      lastError = error;
      console.error(`  ! ${name} from ${source.id} failed: ${error.message}`);
    }
  }
  throw new Error(`all sources failed for ${name}: ${lastError?.message}`);
}

async function runPool(items, concurrency, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

async function main() {
  const args = parseArgs(process.argv);
  await fsp.mkdir(TARGET_DIR, { recursive: true });

  let committedManifest = null;
  try {
    committedManifest = JSON.parse(await fsp.readFile(MANIFEST_PATH, 'utf8'));
  } catch {
    // No committed manifest yet (first fetch).
  }
  const expectedByName = new Map(
    (committedManifest?.files ?? []).map((file) => [file.name, file]),
  );

  const files = [];
  const indices = Array.from({ length: FILE_COUNT }, (_, i) => i + 1);

  await runPool(indices, args.concurrency, async (index) => {
    const name = `kodim${String(index).padStart(2, '0')}.png`;
    const target = path.join(TARGET_DIR, name);

    if (!args.force) {
      try {
        const existing = await fsp.readFile(target);
        const hash = sha256(existing);
        const expected = expectedByName.get(name);
        if (!expected || expected.sha256 === hash) {
          const dims = pngDimensions(existing);
          files[index - 1] = {
            name,
            bytes: existing.length,
            sha256: hash,
            width: dims.width,
            height: dims.height,
            cached: true,
          };
          console.log(`= ${name} already present (${existing.length} bytes)`);
          return;
        }
        console.log(`~ ${name} hash mismatch, re-downloading`);
      } catch {
        // missing file -> download
      }
    }

    const downloaded = await downloadOne(index);
    const hash = sha256(downloaded.buffer);
    const expected = expectedByName.get(name);
    if (expected && expected.sha256 !== hash) {
      throw new Error(
        `${name} SHA-256 mismatch vs committed manifest:\n  got      ${hash}\n  expected ${expected.sha256}`,
      );
    }

    // Atomic-ish write: temp file then rename.
    const tmp = `${target}.tmp-${process.pid}`;
    await fsp.writeFile(tmp, downloaded.buffer);
    await fsp.rename(tmp, target);

    files[index - 1] = {
      name,
      bytes: downloaded.buffer.length,
      sha256: hash,
      width: downloaded.width,
      height: downloaded.height,
      source: downloaded.source,
    };
    console.log(`+ ${name} ${downloaded.width}x${downloaded.height} ${downloaded.buffer.length} bytes via ${downloaded.source}`);
  });

  // Always write a local checksum file next to the images (ignored by git).
  const checksumLines = files.map((f) => `${f.sha256}  ${f.name}`).join('\n') + '\n';
  await fsp.writeFile(path.join(TARGET_DIR, 'SHA256SUMS'), checksumLines);

  const manifest = {
    schema: 'image-io-research/corpus-manifest/v1',
    corpus: 'kodak-lossless-true-color',
    title: 'Kodak Lossless True Color Image Suite (PhotoCD PCD0992)',
    license:
      'Copyright Eastman Kodak Company; widely redistributed for compression research. ' +
      'Images are fetched on demand and are not part of this repository. ' +
      'See https://r0k.us/graphics/kodak/ for the canonical distribution and disclaimer.',
    canonicalSource: 'https://r0k.us/graphics/kodak/',
    fileNaming: 'kodimNN.png, each 768x512 or 512x768, 24-bit PNG',
    fileCount: files.length,
    files: files.map(({ cached, source, ...rest }) => rest),
  };

  if (args.updateManifest) {
    await fsp.mkdir(path.dirname(MANIFEST_PATH), { recursive: true });
    await fsp.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`\nWrote committed manifest: ${path.relative(REPO_ROOT, MANIFEST_PATH)}`);
  } else if (committedManifest) {
    console.log(`\nAll ${files.length} files verified against committed manifest.`);
  } else {
    console.log(
      `\nFetched ${files.length} files. Run again with --update-manifest to write the committed manifest.`,
    );
  }
}

main().catch((error) => {
  console.error('fetch-corpus failed:', error);
  process.exitCode = 1;
});
