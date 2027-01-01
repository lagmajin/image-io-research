#!/usr/bin/env node
// Experiment 002 — sharp/libvips decode / encode / write pipeline benchmark.
//
// For a synthetic photoish RGB image this compares, per output format:
//   encode-buffer : raw pixels -> encoded Buffer (codec only)
//   encode-write  : raw pixels -> encoded Buffer -> file (split timings)
//   to-file       : source JPEG -> sharp pipeline -> output file
// and adds JPEG decode-to-raw plus streaming JPEG/WebP pipelines.
//
// Usage:
//   node src/bench.mjs [--smoke] [--no-save] [--width N] [--height N]
//                      [--iterations N] [--warmup N] [--avif-effort N]

import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

import { summarize, round, MiB } from './stats.mjs';
import { buildMarkdown } from './report.mjs';

const EXPERIMENT = '002-sharp-encode';
const EXPERIMENT_VERSION = '0.1.0';
const SCHEMA = 'image-io-research/bench-result/v1';

let sharp;
try {
  ({ default: sharp } = await import('sharp'));
} catch {
  console.error(`[${EXPERIMENT}] sharp is not installed.`);
  console.error(`[${EXPERIMENT}] Run "npm install" in experiments/002-sharp-encode first.`);
  process.exit(2);
}

const require = createRequire(import.meta.url);

function log(...args) {
  console.error(`[${EXPERIMENT}]`, ...args);
}

function printHelp() {
  process.stdout.write(`Experiment ${EXPERIMENT}\n\n`);
  process.stdout.write('Options:\n');
  process.stdout.write('  --smoke            Tiny fast run (640x480, 1 iteration), implies --no-save\n');
  process.stdout.write('  --no-save          Do not write JSON/Markdown result files\n');
  process.stdout.write('  --width N          Source width in pixels (default 2560)\n');
  process.stdout.write('  --height N         Source height in pixels (default 1440)\n');
  process.stdout.write('  --iterations N     Measured iterations (default 3)\n');
  process.stdout.write('  --warmup N         Untimed warm-up iterations (default 1)\n');
  process.stdout.write('  --avif-effort N    AVIF effort 0-10 (default 4)\n');
}

function parseArgs(argv) {
  const args = {
    smoke: false,
    save: true,
    width: 2560,
    height: 1440,
    iterations: 3,
    warmup: 1,
    avifEffort: 4,
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case '--smoke':
        args.smoke = true;
        break;
      case '--no-save':
        args.save = false;
        break;
      case '--width':
        args.width = Number(value());
        break;
      case '--height':
        args.height = Number(value());
        break;
      case '--iterations':
        args.iterations = Number(value());
        break;
      case '--warmup':
        args.warmup = Number(value());
        break;
      case '--avif-effort':
        args.avifEffort = Number(value());
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument: ${arg} (use --help)`);
    }
  }

  if (args.smoke) {
    args.width = 640;
    args.height = 480;
    args.iterations = 1;
    args.warmup = 1;
    args.save = false;
  }

  for (const [key, value] of [
    ['width', args.width],
    ['height', args.height],
    ['iterations', args.iterations],
    ['warmup', args.warmup],
    ['avifEffort', args.avifEffort],
  ]) {
    if (!Number.isFinite(value) || value < 0 || (key !== 'warmup' && value <= 0)) {
      throw new Error(`Invalid value for ${key}: ${value}`);
    }
  }

  args.pixels = args.width * args.height;
  args.megapixels = args.pixels / 1_000_000;
  return args;
}

// Deterministic synthetic "photoish" RGB: smooth gradients + fine detail.
// Three channels match what JPEG decode produces, keeping raw and file paths
// comparable; alpha/transparency scenarios are added in later experiments.
function makePhotoishRGB(width, height, seed = 20260101) {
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

function buildFormats(sharpInstance, args) {
  const formats = [
    {
      id: 'jpeg-q80',
      ext: 'jpg',
      apply: (img) => img.jpeg({ quality: 80 }),
    },
    {
      id: 'jpeg-q85-moz',
      ext: 'jpg',
      apply: (img) => img.jpeg({ quality: 85, mozjpeg: true }),
    },
    {
      id: 'webp-q80',
      ext: 'webp',
      apply: (img) => img.webp({ quality: 80 }),
    },
    {
      id: `avif-q50-e${args.avifEffort}`,
      ext: 'avif',
      apply: (img) => img.avif({ quality: 50, effort: args.avifEffort }),
    },
    {
      id: 'png-l6',
      ext: 'png',
      apply: (img) => img.png({ compressionLevel: 6 }),
    },
  ];

  const jxlOutput = sharpInstance.format?.jxl?.output;
  const jxlMethod = typeof sharpInstance.prototype?.jxl === 'function';
  if (jxlMethod && jxlOutput && (jxlOutput.buffer || jxlOutput.file)) {
    formats.push({
      id: 'jxl-q75-e5',
      ext: 'jxl',
      apply: (img) => img.jxl({ quality: 75, effort: 5 }),
    });
  }

  return formats;
}

function buildScenarios(formats, rawOptions) {
  const scenarios = [
    {
      id: 'decode-jpeg-to-raw',
      label: 'decode source JPEG → raw pixels',
      kind: 'decode',
      ext: null,
      notes: ['JPEG decoded to raw scanlines (3 channels)'],
      run: async (ctx) => {
        const raw = await sharp(ctx.sourcePath, { failOn: 'error' }).raw().toBuffer();
        return { outBytes: raw.length };
      },
    },
  ];

  for (const fmt of formats) {
    scenarios.push({
      id: `encode-buffer:${fmt.id}`,
      label: `raw RGBA → ${fmt.id} buffer`,
      kind: 'encode-buffer',
      ext: null,
      notes: ['codec + memory output; no file IO'],
      run: async (ctx) => {
        const encoded = await fmt
          .apply(sharp(ctx.rawBuffer, ctx.rawOptions))
          .toBuffer();
        return { outBytes: encoded.length };
      },
    });

    scenarios.push({
      id: `encode-write:${fmt.id}`,
      label: `raw RGBA → ${fmt.id} buffer → write file`,
      kind: 'encode-write',
      ext: fmt.ext,
      notes: ['stage timings separate encode and write'],
      run: async (ctx, tag, outPath) => {
        const tEncodeStart = performance.now();
        const encoded = await fmt
          .apply(sharp(ctx.rawBuffer, ctx.rawOptions))
          .toBuffer();
        const tEncoded = performance.now();
        await fsp.writeFile(outPath, encoded);
        const tWritten = performance.now();
        return {
          outBytes: encoded.length,
          encodeMs: tEncoded - tEncodeStart,
          writeMs: tWritten - tEncoded,
        };
      },
    });

    scenarios.push({
      id: `to-file:${fmt.id}`,
      label: `source JPEG → ${fmt.id} file via sharp`,
      kind: 'to-file',
      ext: fmt.ext,
      notes: ['decode + encode + write inside sharp/libvips'],
      run: async (ctx, tag, outPath) => {
        await fmt.apply(sharp(ctx.sourcePath, { failOn: 'error' })).toFile(outPath);
        return {};
      },
    });
  }

  // Streaming pipeline variants for the two most common web formats.
  for (const id of ['jpeg-q80', 'webp-q80']) {
    const fmt = formats.find((f) => f.id === id);
    if (!fmt) continue;
    scenarios.push({
      id: `stream:${fmt.id}`,
      label: `read stream → sharp ${fmt.id} → write stream`,
      kind: 'stream',
      ext: fmt.ext,
      notes: ['back-pressured streaming pipeline'],
      run: async (ctx, tag, outPath) => {
        await pipeline(
          fs.createReadStream(ctx.sourcePath),
          fmt.apply(sharp()),
          fs.createWriteStream(outPath),
        );
        return {};
      },
    });
  }

  return scenarios;
}

async function runScenario(scenario, context, args) {
  const measuredIterations = scenario.iterations ?? args.iterations;
  const result = {
    id: scenario.id,
    label: scenario.label,
    kind: scenario.kind,
    notes: scenario.notes ?? [],
    inputPixels: context.pixels,
    requestedIterations: args.iterations,
    iterations: measuredIterations,
    runs: [],
    stats: null,
    stageStats: null,
    outputBytes: null,
    rssMB: null,
  };

  // Scenario IDs contain ':' (e.g. "to-file:jpeg-q80"); ':' is an NTFS
  // Alternate Data Stream separator, so it must never appear in a file name.
  const fileSlug = (id) => id.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const pathFor = (tag) =>
    scenario.ext
      ? path.join(context.runtimeDir, `${fileSlug(scenario.id)}.${tag}.${scenario.ext}`)
      : null;

  for (let w = 0; w < args.warmup; w++) {
    const outPath = pathFor(`warm${w}`);
    if (outPath) await fsp.rm(outPath, { force: true });
    try {
      await scenario.run(context, `warm${w}`, outPath);
    } finally {
      if (outPath) await fsp.rm(outPath, { force: true }).catch(() => {});
    }
  }

  for (let i = 0; i < measuredIterations; i++) {
    const tag = `run${i}`;
    const outPath = pathFor(tag);
    if (outPath) await fsp.rm(outPath, { force: true });

    let sample;
    try {
      const t0 = performance.now();
      const runResult = await scenario.run(context, tag, outPath);
      const t1 = performance.now();

      sample = {
        ms: round(t1 - t0, 3),
        outBytes: runResult?.outBytes ?? null,
      };
      if (runResult?.encodeMs != null) {
        sample.encodeMs = round(runResult.encodeMs, 3);
        sample.writeMs = round(runResult.writeMs, 3);
      }
      if (outPath && sample.outBytes == null) {
        const stat = await fsp.stat(outPath);
        sample.outBytes = stat.size;
      }
    } finally {
      if (outPath) await fsp.rm(outPath, { force: true }).catch(() => {});
    }

    result.runs.push(sample);
    result.outputBytes = sample.outBytes ?? result.outputBytes;
  }

  result.stats = summarize(result.runs.map((r) => r.ms));
  const encodeSamples = result.runs.map((r) => r.encodeMs).filter((v) => Number.isFinite(v));
  const writeSamples = result.runs.map((r) => r.writeMs).filter((v) => Number.isFinite(v));
  if (encodeSamples.length > 0) {
    result.stageStats = {
      encodeMs: summarize(encodeSamples)?.medianMs ?? null,
      writeMs: summarize(writeSamples)?.medianMs ?? null,
    };
  }
  result.rssMB = round(process.memoryUsage().rss / MiB, 1);
  return result;
}

async function main() {
  const args = parseArgs(process.argv);
  const startedAt = new Date().toISOString();

  const experimentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const repoRoot = path.resolve(experimentDir, '..', '..');
  const runtimeDir = path.join(repoRoot, 'data', 'runtime', EXPERIMENT);
  const resultsDir = path.join(experimentDir, 'results');
  await fsp.mkdir(runtimeDir, { recursive: true });
  await fsp.mkdir(resultsDir, { recursive: true });

  // Remove libvips operation-cache effects between repeated identical runs.
  sharp.cache(false);
  const concurrency = sharp.concurrency();

  // sharp exposes its own version (and all codec versions) at runtime;
  // requiring sharp/package.json directly is blocked by its exports map.
  let sharpVersion = sharp.versions?.sharp ?? 'unknown';
  if (sharpVersion === 'unknown') {
    try {
      sharpVersion = require('sharp/package.json').version;
    } catch {
      // package metadata unavailable; keep "unknown".
    }
  }

  log(`generating ${args.width}x${args.height} synthetic RGB source...`);
  const rawBuffer = makePhotoishRGB(args.width, args.height);
  const rawOptions = { raw: { width: args.width, height: args.height, channels: 3 } };

  const sourceJpegQuality = 92;
  const sourcePath = path.join(runtimeDir, `source-${args.width}x${args.height}-q${sourceJpegQuality}.jpg`);
  await sharp(rawBuffer, rawOptions).jpeg({ quality: sourceJpegQuality }).toFile(sourcePath);
  const sourceStat = await fsp.stat(sourcePath);
  const source = {
    width: args.width,
    height: args.height,
    bytes: sourceStat.size,
    jpegQuality: sourceJpegQuality,
  };
  log(`source JPEG: ${(sourceStat.size / MiB).toFixed(2)} MiB`);

  const formats = buildFormats(sharp, args);
  const scenarios = buildScenarios(formats, rawOptions);

  const supportedOutputFormats = Object.entries(sharp.format)
    .filter(([, info]) => info.output && (info.output.file || info.output.buffer))
    .map(([name]) => name)
    .sort();

  const environment = {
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
      versions: sharp.versions ?? null,
      concurrency: typeof concurrency === 'number' ? concurrency : null,
      supportedOutputFormats,
    },
  };

  const context = {
    args,
    rawBuffer,
    rawOptions,
    sourcePath,
    runtimeDir,
    width: args.width,
    height: args.height,
    pixels: args.pixels,
  };

  const scenarioResults = [];
  const skipped = [];

  if (!formats.some((f) => f.id.startsWith('jxl'))) {
    skipped.push({
      id: 'jxl-q75-e5',
      reason: 'JPEG XL output is not enabled in this sharp/libvips build',
    });
  }

  for (const scenario of scenarios) {
    log(`running ${scenario.id} ...`);
    const result = await runScenario(scenario, context, args);
    scenarioResults.push(result);
    log(`  ${scenario.id.padEnd(34)} median ${String(result.stats?.medianMs).padStart(9)} ms`);
  }

  const finishedAt = new Date().toISOString();
  const result = {
    schema: SCHEMA,
    experiment: EXPERIMENT,
    experimentVersion: EXPERIMENT_VERSION,
    startedAt,
    finishedAt,
    environment,
    parameters: {
      width: args.width,
      height: args.height,
      pixels: args.pixels,
      megapixels: args.megapixels,
      iterations: args.iterations,
      warmup: args.warmup,
      avifEffort: args.avifEffort,
    },
    source,
    scenarios: scenarioResults,
    skipped,
  };

  const markdown = buildMarkdown(result);

  if (args.save) {
    const fileBase = `${EXPERIMENT}-${process.platform}-${process.arch}`;
    await fsp.writeFile(path.join(resultsDir, `${fileBase}.json`), JSON.stringify(result, null, 2));
    await fsp.writeFile(path.join(resultsDir, `${fileBase}.md`), markdown);
    log(`saved results/${fileBase}.json and results/${fileBase}.md`);
  }

  process.stdout.write(`${markdown}\n`);
}

main().catch((error) => {
  console.error(`[${EXPERIMENT}] benchmark failed:`, error);
  process.exitCode = 1;
});
