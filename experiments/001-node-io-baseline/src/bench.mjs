#!/usr/bin/env node
// Experiment 001 — zero-dependency Node.js IO + byte-stream compression baseline.
//
// Measures: whole-buffer writes, chunked streams, raw fd writes, fsync cost,
// OS copy, read strategies, read+hash verification, and gzip/brotli/zstd
// file-to-file compression pipelines.
//
// Usage:
//   node src/bench.mjs [--smoke] [--no-save] [--iterations N] [--warmup N]
//                      [--size-mb N] [--chunk-kb N]
//                      [--pattern zero|solid|gradient|mixed|noise]
//                      [--seed N] [--out-dir DIR]

import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

import { makeBuffer, PATTERNS } from './patterns.mjs';
import { summarize, round, MiB } from './stats.mjs';
import { buildMarkdown } from './report.mjs';

const EXPERIMENT = '001-node-io-baseline';
const EXPERIMENT_VERSION = '0.1.0';
const SCHEMA = 'image-io-research/bench-result/v1';

function log(...args) {
  console.error(`[${EXPERIMENT}]`, ...args);
}

function printHelp() {
  process.stdout.write(`Experiment ${EXPERIMENT}\n\n`);
  process.stdout.write('Options:\n');
  process.stdout.write('  --smoke            Tiny fast run (4 MiB, 1 iteration), implies --no-save\n');
  process.stdout.write('  --no-save          Do not write JSON/Markdown result files\n');
  process.stdout.write('  --iterations N     Measured iterations (default 5)\n');
  process.stdout.write('  --warmup N         Untimed warm-up iterations (default 1)\n');
  process.stdout.write('  --size-mb N        Workload size in MiB (default 64)\n');
  process.stdout.write('  --chunk-kb N       Stream/fd chunk size in KiB (default 1024)\n');
  process.stdout.write(`  --pattern P        ${PATTERNS.join(' | ')} (default mixed)\n`);
  process.stdout.write('  --seed N           PRNG seed for synthetic patterns (default 20260101)\n');
  process.stdout.write('  --out-dir DIR      Scratch directory (default <repo>/data/runtime/001...)\n');
}

function parseArgs(argv) {
  const args = {
    smoke: false,
    save: true,
    iterations: 5,
    warmup: 1,
    sizeMB: 32,
    pattern: 'mixed',
    seed: 20260101,
    chunkKB: 1024,
    outDir: null,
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
      case '--iterations':
        args.iterations = Number(value());
        break;
      case '--warmup':
        args.warmup = Number(value());
        break;
      case '--size-mb':
        args.sizeMB = Number(value());
        break;
      case '--chunk-kb':
        args.chunkKB = Number(value());
        break;
      case '--pattern':
        args.pattern = value();
        break;
      case '--seed':
        args.seed = Number(value());
        break;
      case '--out-dir':
        args.outDir = value();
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
    args.sizeMB = 4;
    args.iterations = 1;
    args.warmup = 1;
    args.save = false;
  }

  if (!Number.isFinite(args.sizeMB) || args.sizeMB <= 0) throw new Error('--size-mb must be > 0');
  if (!Number.isInteger(args.iterations) || args.iterations < 1) throw new Error('--iterations must be an integer >= 1');
  if (!Number.isInteger(args.warmup) || args.warmup < 0) throw new Error('--warmup must be an integer >= 0');
  if (!Number.isFinite(args.chunkKB) || args.chunkKB <= 0) throw new Error('--chunk-kb must be > 0');
  if (!PATTERNS.includes(args.pattern)) throw new Error(`--pattern must be one of: ${PATTERNS.join(', ')}`);

  args.sizeBytes = Math.floor(args.sizeMB * MiB);
  args.chunkBytes = Math.max(4096, Math.floor(args.chunkKB * 1024));
  return args;
}

async function collectEnvironment() {
  const cpus = os.cpus();
  return {
    runtime: 'node',
    runtimeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    cpuModel: cpus[0]?.model?.trim() ?? null,
    coresLogical: typeof os.availableParallelism === 'function' ? os.availableParallelism() : cpus.length,
    memoryBytes: os.totalmem(),
    uvThreadpoolSize: process.env.UV_THREADPOOL_SIZE ?? null,
    libraries: {
      'node:zlib': 'built-in',
      zstdStream: typeof zlib.createZstdCompress === 'function',
    },
  };
}

// --- IO strategy implementations -------------------------------------------

function writeStreamBackpressure(filePath, buffer, chunkBytes) {
  return new Promise((resolve, reject) => {
    const stream = fs.createWriteStream(filePath);
    stream.on('error', reject);
    stream.on('finish', resolve);

    let offset = 0;
    const writeNext = () => {
      while (offset < buffer.length) {
        const end = Math.min(offset + chunkBytes, buffer.length);
        const chunk = buffer.subarray(offset, end);
        offset = end;
        if (!stream.write(chunk)) {
          stream.once('drain', writeNext);
          return;
        }
      }
      stream.end();
    };
    writeNext();
  });
}

async function writeFileDescriptor(filePath, buffer, chunkBytes) {
  const handle = await fsp.open(filePath, 'w');
  try {
    for (let offset = 0; offset < buffer.length; offset += chunkBytes) {
      const end = Math.min(offset + chunkBytes, buffer.length);
      await handle.write(buffer, offset, end - offset, null);
    }
  } finally {
    await handle.close();
  }
}

async function compressFilePipeline(sourcePath, targetPath, createTransform, chunkBytes) {
  await pipeline(
    fs.createReadStream(sourcePath, { highWaterMark: chunkBytes }),
    createTransform(),
    fs.createWriteStream(targetPath),
  );
}

// --- Scenario definitions ---------------------------------------------------

function defineScenarios() {
  const scenarios = [
    {
      id: 'write-file',
      label: 'fs.writeFile with whole buffer',
      kind: 'write',
      ext: 'bin',
      notes: ['buffered write; completes at page-cache handoff'],
      run: async (ctx, tag) => {
        await fsp.writeFile(ctx.out(tag), ctx.buffer);
        return {};
      },
    },
    {
      id: 'write-stream',
      label: 'createWriteStream, chunked with back-pressure',
      kind: 'write',
      ext: 'bin',
      notes: ['drain-aware chunked writes'],
      run: async (ctx, tag) => {
        await writeStreamBackpressure(ctx.out(tag), ctx.buffer, ctx.chunkBytes);
        return {};
      },
    },
    {
      id: 'write-fd',
      label: 'open + FileHandle.write loop',
      kind: 'write',
      ext: 'bin',
      notes: ['one awaited write per chunk'],
      run: async (ctx, tag) => {
        await writeFileDescriptor(ctx.out(tag), ctx.buffer, ctx.chunkBytes);
        return {};
      },
    },
    {
      id: 'write-file-fsync',
      label: 'writeFile + fsync (durable)',
      kind: 'write-durable',
      ext: 'bin',
      notes: ['includes fsync/FlushFileBuffers; durable on power loss'],
      run: async (ctx, tag) => {
        const handle = await fsp.open(ctx.out(tag), 'w');
        try {
          await handle.writeFile(ctx.buffer);
          await handle.sync();
        } finally {
          await handle.close();
        }
        return {};
      },
    },
    {
      id: 'copy-file',
      label: 'fs.copyFile (OS-assisted copy)',
      kind: 'copy',
      ext: 'copy.bin',
      notes: ['implementation/kernel dependent; no userspace transform'],
      run: async (ctx, tag) => {
        await fsp.copyFile(ctx.sourcePath, ctx.out(tag, 'copy.bin'));
        return {};
      },
    },
    {
      id: 'read-file',
      label: 'readFile whole file',
      kind: 'read',
      ext: null,
      notes: ['warm page cache'],
      run: async (ctx) => {
        const data = await fsp.readFile(ctx.sourcePath);
        return { bytes: data.length };
      },
    },
    {
      id: 'read-stream',
      label: 'createReadStream chunked consumption',
      kind: 'read',
      ext: null,
      notes: ['for-await loop; warm page cache'],
      run: async (ctx) => {
        let total = 0;
        const stream = fs.createReadStream(ctx.sourcePath, { highWaterMark: ctx.chunkBytes });
        for await (const chunk of stream) total += chunk.length;
        return { bytes: total };
      },
    },
    {
      id: 'read-file-sha256',
      label: 'readFile + SHA-256 verification',
      kind: 'read-verify',
      ext: null,
      notes: ['read plus full-content hash'],
      run: async (ctx) => {
        const data = await fsp.readFile(ctx.sourcePath);
        crypto.createHash('sha256').update(data).digest();
        return { bytes: data.length };
      },
    },
  ];

  for (const level of [1, 6, 9]) {
    scenarios.push({
      id: `gzip-level-${level}`,
      label: `gzip file pipeline, level ${level}`,
      kind: 'compress-gzip',
      ext: 'gz',
      notes: ['read → gzip → write pipeline'],
      run: (ctx, tag) =>
        compressFilePipeline(
          ctx.sourcePath,
          ctx.out(tag, 'gz'),
          () => zlib.createGzip({ level }),
          ctx.chunkBytes,
        ),
    });
  }

  for (const quality of [1, 5, 11]) {
    scenarios.push({
      id: `brotli-q${quality}`,
      label: `brotli file pipeline, quality ${quality}`,
      kind: 'compress-brotli',
      ext: 'br',
      // Quality 11 is orders of magnitude slower; keep its sample count small
      // while still recording a real median of repeated runs. It is excluded
      // from --smoke because its code path is identical to q1/q5.
      iterations: quality === 11 ? 2 : undefined,
      smoke: quality === 11 ? false : true,
      notes:
        quality === 11
          ? ['max quality; very slow encoder', 'measured iterations reduced to 2']
          : ['read → brotli → write pipeline'],
      run: (ctx, tag) =>
        compressFilePipeline(
          ctx.sourcePath,
          ctx.out(tag, 'br'),
          () =>
            zlib.createBrotliCompress({
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality },
            }),
          ctx.chunkBytes,
        ),
    });
  }

  if (typeof zlib.createZstdCompress === 'function') {
    for (const level of [1, 3, 9]) {
      scenarios.push({
        id: `zstd-level-${level}`,
        label: `zstd file pipeline, level ${level}`,
        kind: 'compress-zstd',
        ext: 'zst',
        notes: ['read → zstd → write pipeline'],
        run: (ctx, tag) =>
          compressFilePipeline(
            ctx.sourcePath,
            ctx.out(tag, 'zst'),
            () =>
              zlib.createZstdCompress({
                params: { [zlib.constants.ZSTD_c_compressionLevel]: level },
              }),
            ctx.chunkBytes,
          ),
      });
    }
  }

  return scenarios;
}

// --- Runner -----------------------------------------------------------------

async function executeIteration(scenario, context, tag) {
  const outFile = scenario.ext ? context.out(tag, scenario.ext) : null;
  if (outFile) await fsp.rm(outFile, { force: true });

  let sample;
  try {
    const t0 = performance.now();
    const result = await scenario.run(context, tag);
    const t1 = performance.now();

    sample = {
      ms: round(t1 - t0, 3),
      bytes: result?.bytes ?? context.buffer.length,
      outBytes: null,
    };

    if (outFile) {
      const stat = await fsp.stat(outFile);
      sample.outBytes = stat.size;
    }
  } finally {
    if (outFile) await fsp.rm(outFile, { force: true }).catch(() => {});
  }
  return sample;
}

async function main() {
  const args = parseArgs(process.argv);
  const startedAt = new Date().toISOString();

  const experimentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const repoRoot = path.resolve(experimentDir, '..', '..');
  const runtimeDir = args.outDir
    ? path.resolve(args.outDir)
    : path.join(repoRoot, 'data', 'runtime', EXPERIMENT);
  const resultsDir = path.join(experimentDir, 'results');

  await fsp.mkdir(runtimeDir, { recursive: true });
  await fsp.mkdir(resultsDir, { recursive: true });

  log(`preparing ${args.sizeMB} MiB "${args.pattern}" workload (seed ${args.seed})...`);
  const buffer = makeBuffer(args.sizeBytes, args.pattern, args.seed);
  const sourcePath = path.join(
    runtimeDir,
    `source-${args.pattern}-${args.sizeMB}mb-seed${args.seed}.bin`,
  );
  await fsp.writeFile(sourcePath, buffer);

  const environment = await collectEnvironment();
  const baseContext = {
    args,
    buffer,
    sourcePath,
    runtimeDir,
    chunkBytes: args.chunkBytes,
  };

  const scenarioResults = [];
  const skipped = [];

  for (const scenario of defineScenarios()) {
    if (args.smoke && scenario.smoke === false) {
      skipped.push({ id: scenario.id, reason: 'excluded from --smoke (known slow scenario)' });
      continue;
    }
    if (typeof scenario.available === 'function' && !scenario.available()) {
      skipped.push({ id: scenario.id, reason: scenario.unavailableReason ?? 'unavailable' });
      continue;
    }

    const fileSlug = (id) => id.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const context = {
      ...baseContext,
      out: (tag, ext = 'bin') => path.join(runtimeDir, `${fileSlug(scenario.id)}.${tag}.${ext}`),
    };

    const measuredIterations = scenario.iterations ?? args.iterations;

    const result = {
      id: scenario.id,
      label: scenario.label,
      kind: scenario.kind,
      notes: scenario.notes ?? [],
      inputBytes: buffer.length,
      requestedIterations: args.iterations,
      iterations: measuredIterations,
      runs: [],
      stats: null,
      outputBytes: null,
      rssMB: null,
    };

    for (let w = 0; w < args.warmup; w++) {
      await executeIteration(scenario, context, `warm${w}`);
    }

    for (let i = 0; i < measuredIterations; i++) {
      const sample = await executeIteration(scenario, context, `run${i}`);
      result.runs.push(sample);
      result.outputBytes = sample.outBytes ?? result.outputBytes;
    }

    result.stats = summarize(result.runs.map((r) => r.ms));
    result.rssMB = round(process.memoryUsage().rss / MiB, 1);
    scenarioResults.push(result);
    log(`  ${scenario.id.padEnd(22)} median ${String(result.stats?.medianMs).padStart(9)} ms`);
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
      sizeMB: args.sizeMB,
      sizeBytes: args.sizeBytes,
      iterations: args.iterations,
      warmup: args.warmup,
      pattern: args.pattern,
      seed: args.seed,
      chunkKB: args.chunkKB,
      chunkBytes: args.chunkBytes,
    },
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
