#!/usr/bin/env node
// Experiment 007 — end-to-end batch export pipeline comparison.
//
// Exports every corpus image through a full file→decode→encode→file path
// using three architectures:
//   serial       : one image at a time, libvips default thread count
//   main-pool    : N concurrent async exports with sharp.concurrency(1)
//   worker-pool  : N worker_threads, each sharp.concurrency(1)
//
// Usage:
//   node src/bench.mjs [--smoke] [--no-save] [--source kodak|synthetic]
//                      [--images N] [--iterations N] [--concurrency 2,4,8]

import { performance } from 'node:perf_hooks';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { summarize, round, MiB } from './stats.mjs';
import { SETTINGS, SETTING_ORDER, extensionFor, applySetting } from './settings.mjs';
import { loadKodakInputs, createSyntheticInputs } from './corpus.mjs';
import { buildMarkdown } from './report.mjs';

const EXPERIMENT = '007-batch-pipeline';
const EXPERIMENT_VERSION = '0.1.0';
const SCHEMA = 'image-io-research/bench-result/v1';

const WORKER_URL = new URL('./worker.mjs', import.meta.url);
const DEFAULT_SHARP_CONCURRENCY = sharp.concurrency();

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
    save: 'default',
    source: null,
    images: null,
    iterations: 2,
    concurrencyLevels: [2, 4, 8],
    threadGrid: null,
    codecs: null,
    fixedThreads: null,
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
        args.save = 'none';
        break;
      case '--grid-only':
        // v2 grid sweep: run only the imageConcurrency x codecThreads scenarios.
        args.gridOnly = true;
        args.save = 'grid';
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
      case '--concurrency':
        args.concurrencyLevels = val()
          .split(',')
          .map((x) => Number(x.trim()))
          .filter((x) => Number.isInteger(x) && x > 0);
        break;
      case '--threads': {
        const t = Number(val());
        if (!Number.isInteger(t) || t < 0) throw new Error('bad --threads (use 0 for the library default)');
        args.fixedThreads = t;
        break;
      }
      case '--codecs':
        args.codecs = val().split(',').map((x) => x.trim()).filter(Boolean);
        for (const c of args.codecs) if (!SETTINGS[c]) throw new Error(`unknown codec: ${c}`);
        break;
      case '--grid':
        // Joint imageConcurrency x codecThreads sweep, e.g. "1x24,2x12,4x6".
        args.threadGrid = val()
          .split(',')
          .map((x) => {
            const [c, t] = x.toLowerCase().split('x').map(Number);
            return { imageConcurrency: c, codecThreads: t };
          })
          .filter((g) => {
            if (!(Number.isInteger(g.imageConcurrency) && g.imageConcurrency > 0 && Number.isInteger(g.codecThreads) && g.codecThreads >= 0)) return false;
            if (args.fixedThreads !== null && g.codecThreads !== args.fixedThreads) {
              throw new Error(`--grid thread ${g.codecThreads} does not match --threads ${args.fixedThreads}`);
            }
            return true;
          });
        if (args.threadGrid.length === 0) throw new Error('bad --grid');
        break;
      case '--help':
      case '-h':
        process.stdout.write('See experiments/007-batch-pipeline/README.md\n');
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (args.smoke) {
    args.save = 'none';
    if (!args.source) args.source = 'synthetic';
    if (args.images === null) args.images = 4;
    args.iterations = 1;
    args.concurrencyLevels = [2, 4];
    args.threadGrid = null;
  }
  if (!args.source) args.source = 'kodak';
  if (!['kodak', 'synthetic'].includes(args.source)) throw new Error('--source must be kodak|synthetic');
  if (!Number.isInteger(args.iterations) || args.iterations < 1) throw new Error('bad --iterations');
  if (args.images !== null && (!Number.isInteger(args.images) || args.images < 1)) throw new Error('bad --images');
  return args;
}

// Main-thread bounded pool: `concurrency` async workers share the job queue.
async function runMainPool(jobs, concurrency) {
  let next = 0;
  const latencies = [];
  const bytes = [];
  async function worker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= jobs.length) break;
      const job = jobs[index];
      const t0 = performance.now();
      const info = await applySetting(
        sharp(job.input, { failOn: 'error' }),
        job.setting,
      ).toFile(job.output);
      latencies.push(performance.now() - t0);
      bytes.push(info.size);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()),
  );
  return { latencies, bytes };
}

// Pool of long-lived worker threads; each worker handles one job at a time.
class WorkerPool {
  constructor(size) {
    this.size = size;
    this.workers = Array.from({ length: size }, () => {
      const worker = new Worker(WORKER_URL, {
        workerData: { sharpConcurrency: 1 },
      });
      return worker;
    });
    // Resolve once every worker has loaded its modules and posted `ready`.
    this.ready = Promise.all(
      this.workers.map(
        (worker) =>
          new Promise((resolve, reject) => {
            const onMessage = (message) => {
              if (message.ready) {
                worker.off('error', reject);
                resolve();
              }
            };
            worker.once('message', onMessage);
            worker.once('error', reject);
          }),
      ),
    );
  }

  runBatch(jobs) {
    return new Promise((resolve, reject) => {
      let next = 0;
      let remaining = jobs.length;
      const results = [];
      let settled = false;

      const fail = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };

      const assign = (worker) => {
        if (next >= jobs.length) return;
        const job = jobs[next];
        next += 1;
        worker.postMessage(job);
      };

      for (const worker of this.workers) {
        worker.removeAllListeners('message');
        worker.removeAllListeners('error');
        worker.on('message', (message) => {
          if (!message.ok) {
            fail(new Error(message.error || 'worker job failed'));
            return;
          }
          results.push(message);
          remaining -= 1;
          if (remaining === 0) {
            if (!settled) {
              settled = true;
              resolve(results);
            }
          } else {
            assign(worker);
          }
        });
        worker.on('error', fail);
        assign(worker);
      }
    });
  }

  async destroy() {
    await Promise.all(this.workers.map((w) => w.terminate().catch(() => {})));
  }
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

  // Inputs.
  let inputs;
  if (args.source === 'kodak') {
    log('loading + verifying Kodak inputs...');
    inputs = await loadKodakInputs();
    if (args.images !== null) inputs = inputs.slice(0, args.images);
  } else {
    const count = args.images ?? 4;
    log(`generating ${count} synthetic source PNGs...`);
    inputs = await createSyntheticInputs(path.join(runtimeDir, 'input-synthetic'), count, sharp);
  }
  if (inputs.length === 0) throw new Error('no input images');

  // v2: the codec thread count for this run must be set BEFORE the first
  // sharp call. Otherwise libvips builds its worker pool at the default size
  // (the synthetic input generation or warm-up PNG would trigger it), and a
  // later sharp.concurrency(N) does not resize the already-created pool.
  // `--grid-only --threads N` sets one count for the whole process and
  // asserts that every scenario row uses it. Omit `--threads` to run the
  // original per-scenario behaviour (default pool, never resized).
  if (args.fixedThreads !== null) {
    sharp.concurrency(args.fixedThreads === 0 ? DEFAULT_SHARP_CONCURRENCY : args.fixedThreads);
    const active = sharp.concurrency();
    if (active !== (args.fixedThreads === 0 ? DEFAULT_SHARP_CONCURRENCY : args.fixedThreads)) {
      throw new Error(`sharp.concurrency(${args.fixedThreads}) did not take effect (active=${active})`);
    }
    log(`codec threads fixed for the whole process: ${active}`);
  } else if (args.gridOnly) {
    throw new Error('--grid-only needs --threads N so the codec pool is fixed before the first sharp call');
  }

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
    sharpVersion: sharp.versions?.sharp ?? 'unknown',
    vipsVersion: sharp.versions?.vips ?? null,
    defaultSharpConcurrency: DEFAULT_SHARP_CONCURRENCY,
  };

  // Tiny shared image for untimed encoder/worker warm-up.
  const warmDir = path.join(runtimeDir, 'warm');
  await fsp.mkdir(warmDir, { recursive: true });
  const warmInput = path.join(warmDir, 'warm.png');
  const warmRaw = Buffer.alloc(96 * 64 * 3, 128);
  await sharp(warmRaw, { raw: { width: 96, height: 64, channels: 3 } }).png().toFile(warmInput);

  const scenarios = [];

  for (const codec of args.codecs ?? SETTING_ORDER) {
    const setting = SETTINGS[codec];
    const definitions = [];
    const BASE = [];
    if (!args.gridOnly) {
      BASE.push(
        {
          id: `serial-mt__${codec}`,
          group: 'serial',
          label: 'serial, libvips default threads',
          concurrency: 1,
          sharpThreads: 'default',
          kind: 'main',
        },
        {
          id: `serial-t1__${codec}`,
          group: 'serial',
          label: 'serial, sharp.concurrency(1)',
          concurrency: 1,
          sharpThreads: 1,
          kind: 'main',
        },
        ...args.concurrencyLevels.map((c) => ({
          id: `main-c${c}__${codec}`,
          group: 'main-pool',
          label: `main-thread pool, c=${c}`,
          concurrency: c,
          sharpThreads: 1,
          kind: 'main',
        })),
        ...args.concurrencyLevels.map((c) => ({
          id: `worker-c${c}__${codec}`,
          group: 'worker-pool',
          label: `worker pool, c=${c}`,
          concurrency: c,
          sharpThreads: 1,
          kind: 'worker',
        })),
      );
    }
    definitions.push(...BASE);
    // v2: joint sweep of image concurrency x libvips thread count (0 = default).
    for (const g of args.threadGrid ?? []) {
      definitions.push({
        id: `grid-c${g.imageConcurrency}-t${g.codecThreads || 'mt'}__${codec}`,
        group: 'grid',
        label: `grid, images=${g.imageConcurrency}, codec threads=${g.codecThreads || 'default'}`,
        // For the joint grid the label carries the codec too so rows of
        // different codecs are unambiguous in one table.
        gridCodec: codec,
        concurrency: g.imageConcurrency,
        sharpThreads: g.codecThreads || 'default',
        kind: 'main',
      });
    }

    for (const definition of definitions) {
      // v2: codec selection per scenario (--codecs, default: both).
      log(`running ${definition.id} ...`);
      const outputRoot = path.join(runtimeDir, 'out', definition.id.replace(/[^a-zA-Z0-9._-]+/g, '_'));
      await fsp.mkdir(outputRoot, { recursive: true });

      if (definition.kind === 'main' && args.fixedThreads === null) {
        // Only for v1 scenarios. The grid requires --threads (set before the
        // first sharp call), so the pool is never resized mid-run.
        sharp.concurrency(
          definition.sharpThreads === 'default'
            ? DEFAULT_SHARP_CONCURRENCY
            : definition.sharpThreads === 1
              ? 1
              : definition.sharpThreads,
        );
      }

      const pool = definition.kind === 'worker' ? new WorkerPool(definition.concurrency) : null;
      const batchSamples = [];
      const allLatencies = [];
      const batchOutputBytes = [];

      try {
        // Untimed warm-up: initialize encoders (and every worker) so the
        // measured batches do not pay codec/module first-use costs.
        if (pool) {
          await pool.ready;
          const warmJobs = Array.from({ length: definition.concurrency }, (_, i) => ({
            id: `warm-${i}`,
            input: warmInput,
            output: path.join(warmDir, `${definition.id}-warm-${i}.${extensionFor(setting)}`),
            setting,
          }));
          await pool.runBatch(warmJobs);
          await Promise.all(warmJobs.map((job) => fsp.rm(job.output, { force: true })));
        } else {
          // Warm-up matches the measured rows: same input images, same
          // concurrency, same sharp pipeline (file -> decode -> encode -> file).
          const warmJobs = inputs.map((input, index) => ({
            id: `warm-main-${index}`,
            input: input.path,
            output: path.join(warmDir, `${definition.id}-warm-${index}.${extensionFor(setting)}`),
            setting,
          }));
          await runMainPool(warmJobs, definition.concurrency);
          await Promise.all(warmJobs.map((job) => fsp.rm(job.output, { force: true })));
        }

        for (let iteration = 0; iteration < args.iterations; iteration++) {
          const iterationDir = path.join(outputRoot, `iter-${iteration}`);
          await fsp.mkdir(iterationDir, { recursive: true });
          const jobs = inputs.map((input, index) => ({
            id: `${iteration}-${index}`,
            input: input.path,
            output: path.join(
              iterationDir,
              `export-${String(index).padStart(3, '0')}.${extensionFor(setting)}`,
            ),
            setting,
          }));

          const t0 = performance.now();
          let latencies;
          let bytes;
          if (pool) {
            const results = await pool.runBatch(jobs);
            latencies = results.map((r) => r.ms);
            bytes = results.map((r) => r.bytes);
          } else {
            const result = await runMainPool(jobs, definition.concurrency);
            latencies = result.latencies;
            bytes = result.bytes;
          }
          const t1 = performance.now();

          batchSamples.push(round(t1 - t0, 3));
          allLatencies.push(...latencies);
          batchOutputBytes.push(bytes.reduce((sum, value) => sum + value, 0));
        }
      } finally {
        if (pool) await pool.destroy();
        await fsp.rm(outputRoot, { recursive: true, force: true }).catch(() => {});
      }

      const stats = summarize(batchSamples);
      const latencyStats = summarize(allLatencies.map((v) => round(v, 3)));
      const rssMB = round(process.memoryUsage().rss / MiB, 1);

      scenarios.push({
        id: definition.id,
        label: definition.label,
        group: definition.group,
        runs: batchSamples.map((ms) => ({ ms })),
        stats,
        latencyStats,
        outputBytes: Math.round(median(batchOutputBytes) ?? 0),
        rssMB,
        params: {
          codec,
          architecture: definition.group,
          imageConcurrency: definition.concurrency,
          sharpThreads: definition.sharpThreads,
          images: inputs.length,
          iterations: args.iterations,
        },
      });
      log(`  ${definition.id.padEnd(26)} batch median ${String(stats?.medianMs).padStart(8)} ms`);
    }
  }

  // Restore library default for any downstream tooling in the same process.
  sharp.concurrency(DEFAULT_SHARP_CONCURRENCY);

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
      images: inputs.length,
      iterations: args.iterations,
      concurrencyLevels: args.concurrencyLevels,
      codecs: SETTING_ORDER,
      threadGrid: args.threadGrid,
      fixedThreads: args.fixedThreads,
    },
    codecs: args.codecs ?? SETTING_ORDER,
    scenarios,
  };

  const markdown = buildMarkdown(result);
  if (args.save !== 'none') {
    const base = args.save === 'grid'
      ? `${EXPERIMENT}-grid-threads-${process.platform}-${process.arch}`
      : `${EXPERIMENT}-${process.platform}-${process.arch}`;
    await fsp.writeFile(path.join(resultsDir, `${base}.json`), JSON.stringify(result, null, 2));
    await fsp.writeFile(path.join(resultsDir, `${base}.md`), markdown);
    log(`saved results/${base}.json and .md`);
    if (args.save === 'grid') {
      // The grid JSON is only trustable if every row really used one thread count.
      const threadsUsed = new Set(scenarios.map((s) => s.params?.sharpThreads));
      if (threadsUsed.size !== 1) {
        throw new Error(`grid rows used different thread counts: ${[...threadsUsed].join(', ')}`);
      }
      log(`grid rows all used sharp threads = ${[...threadsUsed][0]} (process value ${sharp.concurrency()})`);
    }
  }
  process.stdout.write(`${markdown}\n`);
}

main().catch((error) => {
  console.error(`[${EXPERIMENT}] benchmark failed:`, error);
  process.exitCode = 1;
});
