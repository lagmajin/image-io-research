#!/usr/bin/env node
// Experiment 007 v2 — stage overlap benchmark (new result file).
//
// Compares, for the same batch of images and the same codec setting:
//   current4 : the v2 "4 images in flight" setup (4 async sharp toFile
//              pipelines on the main thread, codec threads = default)
//   overlap  : the new stage pipeline (read -> decode -> encode -> write)
//              with bounded queues (src/stage-pipeline.mjs)
//
// The comparison works on one batch process. The codec thread count is set
// before the first sharp call, and every scenario is warmed up with the same
// 24 images at the same worker counts.
//
// Usage:
//   node src/bench-overlap.mjs [--smoke] [--no-save] [--source kodak|synthetic]
//                              [--images N] [--iterations N] [--codecs a,b]
//                              [--stages "read,decode,encode,write"]
//                              [--queue N] [--threads N]
//   No-save grid style output goes to
//   results/007-batch-pipeline-overlap-<platform>-<arch>.{json,md}

import { performance } from 'node:perf_hooks';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';
import { summarize, round, MiB } from './stats.mjs';
import { SETTINGS, SETTING_ORDER, extensionFor, applySetting } from './settings.mjs';
import { loadKodakInputs, createSyntheticInputs } from './corpus.mjs';
import { runStagePipeline } from './stage-pipeline.mjs';
import { buildMarkdown } from './report.mjs';

const EXPERIMENT = '007-batch-pipeline';
const EXPERIMENT_VERSION = '0.2.0';
const SCHEMA = 'image-io-research/bench-result/v1';
const DEFAULT_SHARP_CONCURRENCY = sharp.concurrency();

function log(...args) {
  console.error(`[${EXPERIMENT}-overlap]`, ...args);
}

function parseArgs(argv) {
  const args = {
    smoke: false,
    save: true,
    source: 'kodak',
    images: null,
    iterations: 5,
    codecs: SETTING_ORDER,
    baseline: 4,
    // Per-job stages: one read, one decode, one encode (the real codec work),
    // one write. The compute stage keeps the codec at its default threads, so
    // `encode` = 4 processes 4 images at a time, the same as the baseline.
    stages: { read: 1, decode: 1, encode: 1, write: 1 },
    queue: 4,
    threads: 0,
    extra: [],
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
      case '--codecs':
        args.codecs = val().split(',').map((x) => x.trim()).filter(Boolean);
        break;
      case '--stages': {
        // e.g. "read=1,decode=1,encode=4,write=1"
        const s = { ...args.stages };
        for (const part of val().split(',')) {
          const [k, v] = part.split('=');
          if (!(k in s)) throw new Error(`unknown stage: ${k}`);
          s[k] = Number(v);
        }
        args.stages = s;
        break;
      }
      case '--queue':
        args.queue = Number(val());
        break;
      case '--threads':
        args.threads = Number(val());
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
    args.save = false;
    args.source = 'synthetic';
    args.images = args.images ?? 4;
    args.iterations = 1;
  }
  for (const c of args.codecs) if (!SETTINGS[c]) throw new Error(`unknown codec: ${c}`);
  if (!Number.isInteger(args.iterations) || args.iterations < 1) throw new Error('bad --iterations');
  if (!Number.isInteger(args.queue) || args.queue < 1) throw new Error('bad --queue');
  if (!Number.isInteger(args.threads) || args.threads < 0) throw new Error('bad --threads');
  return args;
}

// The v2 baseline: N async sharp pipelines on the main thread (file -> file).
async function runCurrentPool(jobs, setting, concurrency) {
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
      const info = await applySetting(sharp(job.input, { failOn: 'error' }), setting).toFile(job.output);
      latencies.push(performance.now() - t0);
      bytes.push(info.size);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));
  return { latencies, bytes };
}

function parseStages(str) {
  const out = { read: 1, decode: 1, encode: 1, write: 1 };
  if (!str) return out;
  for (const part of str.split(',')) {
    const [k, v] = part.split('=');
    if (!(k in out)) throw new Error(`unknown stage: ${k}`);
    out[k] = Number(v);
  }
  return out;
}

function stagesToString(s) {
  return `read=${s.read},decode=${s.decode},encode=${s.encode},write=${s.write}`;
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

  let inputs;
  if (args.source === 'kodak') {
    log('loading + verifying Kodak inputs...');
    inputs = await loadKodakInputs();
    if (args.images !== null) inputs = inputs.slice(0, args.images);
  } else {
    const count = args.images ?? 4;
    inputs = await createSyntheticInputs(path.join(runtimeDir, 'input-synthetic'), count, sharp);
  }
  if (inputs.length === 0) throw new Error('no input images');

  // Codec threads are fixed before the first sharp call (0 = library default).
  const wantThreads = args.threads === 0 ? DEFAULT_SHARP_CONCURRENCY : args.threads;
  sharp.concurrency(wantThreads);
  if (sharp.concurrency() !== wantThreads) {
    throw new Error(`sharp.concurrency(${args.threads}) did not take effect (active=${sharp.concurrency()})`);
  }
  log(`codec threads fixed for the whole process: ${sharp.concurrency()}`);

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

  const scenarios = [];
  for (const codec of args.codecs) {
    const setting = SETTINGS[codec];
    const definitions = [
      {
        id: `current4__${codec}`,
        group: 'current',
        label: `current: ${args.baseline} images in flight (sharp toFile, default codec threads)`,
        kind: 'current',
        imageConcurrency: args.baseline,
        sharpThreads: 'default',
      },
      {
        id: `overlap__${codec}`,
        group: 'overlap',
        label: `overlap: stages ${stagesToString(args.stages)}, queue ${args.queue}`,
        kind: 'overlap',
        imageConcurrency: args.stages.encode,
        sharpThreads: 'default',
        stages: args.stages,
        queue: args.queue,
      },
    ];

    for (const definition of definitions) {
      log(`running ${definition.id} ...`);
      const outputRoot = path.join(runtimeDir, 'out', definition.id.replace(/[^a-zA-Z0-9._-]+/g, '_'));
      await fsp.mkdir(outputRoot, { recursive: true });
      const batchSamples = [];
      const allLatencies = [];
      const batchOutputBytes = [];
      const stageTotals = [];
      // Per-stage sample arrays (one sample per job per measured batch).
      const stageSamples = { read: [], decode: [], encode: [], write: [] };
      let rssMB = null;
      try {
        // Warm-up: same images, same workers, one full batch, not timed.
        // Warm-up uses the same output directory pattern and is deleted.
        for (const pass of ['warm', ...Array.from({ length: args.iterations }, (_, i) => `iter-${i}`)]) {
          const dir = path.join(outputRoot, pass);
          await fsp.mkdir(dir, { recursive: true });
          const jobs = inputs.map((input, index) => ({
            input: input.path,
            output: path.join(dir, `export-${String(index).padStart(3, '0')}.${extensionFor(setting)}`),
          }));
          if (definition.kind === 'current') {
            const t0 = performance.now();
            const r = await runCurrentPool(jobs, setting, definition.imageConcurrency);
            const ms = performance.now() - t0;
            if (pass !== 'warm') {
              batchSamples.push(round(ms, 3));
              allLatencies.push(...r.latencies);
              batchOutputBytes.push(r.bytes.reduce((s, v) => s + v, 0));
            }
          } else {
            const t0 = performance.now();
            const r = await runStagePipeline(jobs, setting, { ...definition.stages, queue: definition.queue });
            const ms = performance.now() - t0;
            if (pass !== 'warm') {
              for (const [i, v] of r.latencies.entries()) {
                if (!Number.isFinite(v)) throw new Error(`overlap: job ${i} did not finish`);
              }
              batchSamples.push(round(ms, 3));
              allLatencies.push(...r.latencies);
              batchOutputBytes.push(r.bytes.reduce((s, v) => s + v, 0));
              for (const stage of Object.keys(stageSamples)) {
                stageSamples[stage].push(...Object.values(r.stagePerJob[stage]).map((v) => round(v, 3)));
              }
            }
          }
        }
        rssMB = round(process.memoryUsage().rss / MiB, 1);
      } finally {
        await fsp.rm(outputRoot, { recursive: true, force: true }).catch(() => {});
      }

      const stats = summarize(batchSamples);
      const latencyStats = summarize(allLatencies.map((v) => round(v, 3)));
      const scenario = {
        id: definition.id,
        label: definition.label,
        group: definition.group,
        runs: batchSamples.map((ms) => ({ ms })),
        stats,
        latencyStats,
        outputBytes: Math.round(batchOutputBytes.sort((a, b) => a - b)[Math.floor(batchOutputBytes.length / 2)] ?? 0),
        rssMB,
        params: {
          codec,
          architecture: definition.group,
          imageConcurrency: definition.imageConcurrency,
          sharpThreads: definition.sharpThreads,
          images: inputs.length,
          iterations: args.iterations,
          ...(definition.kind === 'overlap'
            ? { stages: definition.stages, queue: definition.queue }
            : {}),
        },
      };
      if (Object.values(stageSamples).some((v) => v.length > 0)) {
        scenario.stageStats = Object.fromEntries(
          Object.entries(stageSamples).map(([stage, values]) => [stage, summarize(values)]),
        );
      }
      scenarios.push(scenario);
      log(`  ${definition.id.padEnd(26)} batch median ${String(stats?.medianMs).padStart(8)} ms`);
    }
  }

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
      codecs: args.codecs,
      baselineImageConcurrency: args.baseline,
      stages: args.stages,
      queue: args.queue,
      threads: args.threads,
      fixedThreads: args.threads,
    },
    codecs: args.codecs,
    scenarios,
  };

  const markdown = buildMarkdown(result);
  if (args.save) {
    const base = `${EXPERIMENT}-overlap-${process.platform}-${process.arch}`;
    await fsp.writeFile(path.join(resultsDir, `${base}.json`), JSON.stringify(result, null, 2));
    await fsp.writeFile(path.join(resultsDir, `${base}.md`), markdown);
    log(`saved results/${base}.json and .md`);
  }
  process.stdout.write(`${markdown}\n`);
}

main().catch((error) => {
  console.error(`[${EXPERIMENT}-overlap] benchmark failed:`, error);
  process.exitCode = 1;
});
