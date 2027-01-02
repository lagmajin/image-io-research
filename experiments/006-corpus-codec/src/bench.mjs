#!/usr/bin/env node
// Experiment 006 — real-corpus codec sweep with size / time / PSNR.
//
// Every image in the Kodak corpus is encoded with each setting; the encoded
// buffer is decoded back and compared to the original lossless pixels with
// RGB PSNR. Outputs JSON + CSV + Markdown.
//
// Usage:
//   node src/bench.mjs [--smoke] [--no-save] [--source kodak|synthetic]
//                      [--images N] [--iterations N]

import { performance } from 'node:perf_hooks';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { round, MiB } from './stats.mjs';
import { psnrRGB, bitsPerPixel } from './metrics.mjs';
import { loadKodakImages, loadSyntheticImages } from './corpus.mjs';
import { buildMarkdown } from './report.mjs';

const EXPERIMENT = '006-corpus-codec';
const EXPERIMENT_VERSION = '0.1.0';
const SCHEMA = 'image-io-research/bench-result/v1';

const require = createRequire(import.meta.url);

let sharp;
try {
  ({ default: sharp } = await import('sharp'));
} catch {
  console.error(`[${EXPERIMENT}] sharp is not installed. Run "npm install" in experiments/006-corpus-codec.`);
  process.exit(2);
}

function log(...args) {
  console.error(`[${EXPERIMENT}]`, ...args);
}

function median(values) {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

function parseArgs(argv) {
  const args = {
    smoke: false,
    save: true,
    source: null, // null = auto (kodak full, synthetic smoke)
    images: null,
    iterations: 1,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      i += 1;
      return argv[i];
    };
    switch (a) {
      case '--smoke':
        args.smoke = true;
        break;
      case '--no-save':
        args.save = false;
        break;
      case '--source':
        args.source = val();
        break;
      case '--images':
        args.images = Number(val());
        break;
      case '--iterations':
        args.iterations = Number(val());
        break;
      case '--help':
      case '-h':
        process.stdout.write('See experiments/006-corpus-codec/README.md\n');
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (args.smoke) {
    args.save = false;
    if (!args.source) args.source = 'synthetic';
    if (args.images === null) args.images = 2;
    args.iterations = 1;
  }
  if (!args.source) args.source = 'kodak';
  if (!['kodak', 'synthetic'].includes(args.source)) throw new Error('--source must be kodak|synthetic');
  if (!Number.isInteger(args.iterations) || args.iterations < 1) throw new Error('bad --iterations');
  return args;
}

// Setting catalog. `apply` mutates a sharp instance with the format options.
function buildSettings() {
  return [
    {
      id: 'jpeg-q60-420',
      format: 'jpeg',
      ext: 'jpg',
      lossless: false,
      apply: (img) => img.jpeg({ quality: 60, chromaSubsampling: '4:2:0' }),
    },
    {
      id: 'jpeg-q75-420',
      format: 'jpeg',
      ext: 'jpg',
      lossless: false,
      apply: (img) => img.jpeg({ quality: 75, chromaSubsampling: '4:2:0' }),
    },
    {
      id: 'jpeg-q85-420',
      format: 'jpeg',
      ext: 'jpg',
      lossless: false,
      apply: (img) => img.jpeg({ quality: 85, chromaSubsampling: '4:2:0' }),
    },
    {
      id: 'jpeg-q95-420',
      format: 'jpeg',
      ext: 'jpg',
      lossless: false,
      apply: (img) => img.jpeg({ quality: 95, chromaSubsampling: '4:2:0' }),
    },
    {
      id: 'jpeg-q75-moz-420',
      format: 'jpeg',
      ext: 'jpg',
      lossless: false,
      apply: (img) => img.jpeg({ quality: 75, chromaSubsampling: '4:2:0', mozjpeg: true }),
    },
    {
      id: 'webp-q60',
      format: 'webp',
      ext: 'webp',
      lossless: false,
      apply: (img) => img.webp({ quality: 60 }),
    },
    {
      id: 'webp-q75',
      format: 'webp',
      ext: 'webp',
      lossless: false,
      apply: (img) => img.webp({ quality: 75 }),
    },
    {
      id: 'webp-q85',
      format: 'webp',
      ext: 'webp',
      lossless: false,
      apply: (img) => img.webp({ quality: 85 }),
    },
    {
      id: 'webp-q95',
      format: 'webp',
      ext: 'webp',
      lossless: false,
      apply: (img) => img.webp({ quality: 95 }),
    },
    {
      id: 'avif-q40-e4',
      format: 'avif',
      ext: 'avif',
      lossless: false,
      apply: (img) => img.avif({ quality: 40, effort: 4 }),
    },
    {
      id: 'avif-q55-e4',
      format: 'avif',
      ext: 'avif',
      lossless: false,
      apply: (img) => img.avif({ quality: 55, effort: 4 }),
    },
    {
      id: 'avif-q70-e4',
      format: 'avif',
      ext: 'avif',
      lossless: false,
      apply: (img) => img.avif({ quality: 70, effort: 4 }),
    },
    {
      id: 'png-l6',
      format: 'png',
      ext: 'png',
      lossless: true,
      apply: (img) => img.png({ compressionLevel: 6 }),
    },
  ];
}

async function collectEnvironment() {
  let sharpVersion = sharp.versions?.sharp ?? 'unknown';
  if (sharpVersion === 'unknown') {
    try {
      sharpVersion = require('sharp/package.json').version;
    } catch {
      /* keep unknown */
    }
  }
  return {
    runtime: 'node',
    runtimeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    cpuModel: os.cpus()[0]?.model?.trim() ?? null,
    coresLogical:
      typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length,
    memoryBytes: os.totalmem(),
    libraries: {
      sharp: sharpVersion,
      vips: sharp.versions?.vips ?? null,
      concurrency: sharp.concurrency(),
    },
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const startedAt = new Date().toISOString();

  const experimentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const resultsDir = path.join(experimentDir, 'results');
  await fsp.mkdir(resultsDir, { recursive: true });

  sharp.cache(false);

  // Load corpus.
  let loaded;
  if (args.source === 'kodak') {
    log('loading + verifying Kodak corpus...');
    loaded = await loadKodakImages(sharp);
  } else {
    log(`generating ${args.images} synthetic images...`);
    loaded = loadSyntheticImages(args.images ?? 2);
  }
  let images = loaded.images;
  if (args.images !== null && args.source === 'kodak') images = images.slice(0, args.images);
  if (images.length === 0) throw new Error('no images to benchmark');

  // Validate settings on a tiny image; unsupported ones are skipped, not fatal.
  const settings = buildSettings();
  const activeSettings = [];
  const skipped = [];
  const probe = Buffer.alloc(64 * 64 * 3, 128);
  for (const setting of settings) {
    try {
      await setting.apply(sharp(probe, { raw: { width: 64, height: 64, channels: 3 } })).toBuffer();
      activeSettings.push(setting);
    } catch (error) {
      skipped.push({ id: setting.id, reason: error.message.split('\n')[0].slice(0, 300) });
      log(`skip ${setting.id}: ${error.message.split('\n')[0]}`);
    }
  }

  // Codec warm-up on the first real image (untimed).
  log('codec warm-up...');
  const first = images[0];
  for (const setting of activeSettings) {
    await setting
      .apply(sharp(first.raw, { raw: { width: first.width, height: first.height, channels: 3 } }))
      .toBuffer()
      .catch(() => {});
  }

  const rows = [];
  const total = images.length * activeSettings.length;
  let done = 0;

  for (const image of images) {
    const rawOptions = { raw: { width: image.width, height: image.height, channels: 3 } };

    for (const setting of activeSettings) {
      // Encode (optionally repeated for timing stability).
      let encoded;
      const encodeSamples = [];
      for (let it = 0; it < args.iterations; it++) {
        const t0 = performance.now();
        encoded = await setting.apply(sharp(image.raw, rawOptions)).toBuffer();
        const t1 = performance.now();
        encodeSamples.push(round(t1 - t0, 3));
      }
      const encodeMs = round(median(encodeSamples), 3);

      // Decode back to raw RGB and time it.
      const dt0 = performance.now();
      const decoded = await sharp(encoded)
        .removeAlpha()
        .raw()
        .toBuffer();
      const dt1 = performance.now();
      const decodeMs = round(dt1 - dt0, 3);

      const { psnr } = psnrRGB(image.raw, decoded);
      const bpp = bitsPerPixel(encoded.length, image.width, image.height);

      rows.push({
        image: image.name,
        setting: setting.id,
        format: setting.format,
        lossless: setting.lossless,
        width: image.width,
        height: image.height,
        bytes: encoded.length,
        bpp: round(bpp, 4),
        encodeMs,
        decodeMs,
        psnrDb: psnr === null ? null : round(psnr, 3),
      });

      done += 1;
      if (done % 13 === 0 || done === total) log(`progress ${done}/${total}`);
    }
  }

  // Aggregate per setting.
  const aggregate = activeSettings.map((setting) => {
    const rowsFor = rows.filter((r) => r.setting === setting.id);
    const bytesList = rowsFor.map((r) => r.bytes);
    const bppList = rowsFor.map((r) => r.bpp);
    const encList = rowsFor.map((r) => r.encodeMs);
    const decList = rowsFor.map((r) => r.decodeMs);
    const psnrList = rowsFor.map((r) => r.psnrDb).filter((v) => v !== null);
    const totalBytes = bytesList.reduce((a, b) => a + b, 0);
    return {
      id: setting.id,
      format: setting.format,
      lossless: setting.lossless,
      images: rowsFor.length,
      totalBytes,
      medianBytes: Math.round(median(bytesList)),
      medianBpp: round(median(bppList), 4),
      medianEncodeMs: round(median(encList), 3),
      medianDecodeMs: round(median(decList), 3),
      medianPsnrDb: setting.lossless || psnrList.length === 0 ? null : round(median(psnrList), 3),
      minPsnrDb: setting.lossless || psnrList.length === 0 ? null : round(Math.min(...psnrList), 3),
    };
  });

  const dimensions = [...new Set(images.map((i) => `${i.width}x${i.height}`))];
  const corpus = {
    source: args.source,
    imageCount: images.length,
    dimensions,
    totalSourceBytes: images.reduce((a, i) => a + (i.sourceBytes ?? 0), 0),
    manifest:
      args.source === 'kodak'
        ? {
            corpus: loaded.manifest?.corpus ?? 'kodak-lossless-true-color',
            canonicalSource: loaded.manifest?.canonicalSource ?? null,
            fileCount: loaded.manifest?.fileCount ?? images.length,
          }
        : null,
  };

  const environment = await collectEnvironment();
  const finishedAt = new Date().toISOString();

  const result = {
    schema: SCHEMA,
    experiment: EXPERIMENT,
    experimentVersion: EXPERIMENT_VERSION,
    startedAt,
    finishedAt,
    environment,
    parameters: {
      source: args.source,
      iterations: args.iterations,
      imagesRequested: args.images,
      settingsCount: activeSettings.length,
    },
    corpus,
    settings: activeSettings.map((s) => ({
      id: s.id,
      format: s.format,
      ext: s.ext,
      lossless: s.lossless,
    })),
    aggregate,
    rows,
    skipped,
  };

  const markdown = buildMarkdown(result);

  // CSV (one row per image × setting).
  const csvHeader = [
    'image', 'setting', 'format', 'lossless', 'width', 'height',
    'bytes', 'bpp', 'encodeMs', 'decodeMs', 'psnrDb',
  ].join(',');
  const csvLines = rows.map((r) =>
    [
      r.image, r.setting, r.format, r.lossless ? 1 : 0, r.width, r.height,
      r.bytes, r.bpp, r.encodeMs, r.decodeMs, r.psnrDb === null ? '' : r.psnrDb,
    ].join(','),
  );
  const csv = `${csvHeader}\n${csvLines.join('\n')}\n`;

  if (args.save) {
    const base = `${EXPERIMENT}-${process.platform}-${process.arch}`;
    await fsp.writeFile(path.join(resultsDir, `${base}.json`), JSON.stringify(result, null, 2));
    await fsp.writeFile(path.join(resultsDir, `${base}.md`), markdown);
    await fsp.writeFile(path.join(resultsDir, `${base}.csv`), csv);
    log(`saved results/${base}.{json,md,csv}`);
  }

  process.stdout.write(`${markdown}\n`);
}

main().catch((error) => {
  console.error(`[${EXPERIMENT}] benchmark failed:`, error);
  process.exitCode = 1;
});
