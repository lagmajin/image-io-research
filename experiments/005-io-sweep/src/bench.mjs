#!/usr/bin/env node
// Experiment 005 — IO chunk-size, concurrency and durability sweep.
//
// Three groups:
//   chunk        : write-stream / write-fd / read-stream across chunk sizes
//   concurrency  : parallel batch write/read across concurrency levels,
//                  under the default libuv pool and (via a child process)
//                  under an enlarged UV_THREADPOOL_SIZE
//   durability   : buffered vs fsync-per-file vs fsync-batch
//
// Usage:
//   node src/bench.mjs [--smoke] [--no-save] [--total-mb N] [--iterations N]
//                      [--file-count N] [--durability-files N]
//                      [--uv-threadpool N] [--no-threadpool-compare]
//   (internal) --child-concurrency --child-out PATH

import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { makeBuffer } from './patterns.mjs';
import { summarize, round, MiB } from './stats.mjs';
import { buildMarkdown } from './report.mjs';

const EXPERIMENT = '005-io-sweep';
const EXPERIMENT_VERSION = '0.1.0';
const SCHEMA = 'image-io-research/bench-result/v1';

function log(...args) {
  console.error(`[${EXPERIMENT}]`, ...args);
}

function parseArgs(argv) {
  const args = {
    smoke: false,
    save: true,
    totalMB: 64,
    iterations: 5,
    warmup: 1,
    chunkSizesKB: [4, 16, 64, 256, 1024, 4096],
    concurrencyLevels: [1, 2, 4, 8, 16, 24],
    fileCount: 64,
    durabilityFiles: 32,
    uvThreadpool: 24,
    compareThreadpool: true,
    childConcurrency: false,
    childOut: null,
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
      case '--total-mb':
        args.totalMB = Number(val());
        break;
      case '--iterations':
        args.iterations = Number(val());
        break;
      case '--file-count':
        args.fileCount = Number(val());
        break;
      case '--durability-files':
        args.durabilityFiles = Number(val());
        break;
      case '--uv-threadpool':
        args.uvThreadpool = Number(val());
        break;
      case '--no-threadpool-compare':
        args.compareThreadpool = false;
        break;
      case '--child-concurrency':
        args.childConcurrency = true;
        break;
      case '--child-out':
        args.childOut = val();
        break;
      case '--help':
      case '-h':
        process.stdout.write('See README.md for experiment 005 options.\n');
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument: ${a}`);
    }
  }

  if (args.smoke) {
    args.save = false;
    args.totalMB = 4;
    args.iterations = 1;
    args.warmup = 1;
    args.fileCount = 8;
    args.durabilityFiles = 8;
    args.chunkSizesKB = [16, 256, 1024];
    args.concurrencyLevels = [1, 8];
  }

  if (!Number.isFinite(args.totalMB) || args.totalMB <= 0) throw new Error('bad --total-mb');
  if (!Number.isInteger(args.iterations) || args.iterations < 1) throw new Error('bad --iterations');
  if (!Number.isInteger(args.fileCount) || args.fileCount < 1) throw new Error('bad --file-count');
  if (!Number.isInteger(args.durabilityFiles) || args.durabilityFiles < 1) throw new Error('bad --durability-files');

  args.totalBytes = Math.floor(args.totalMB * MiB);
  args.fileBytes = Math.floor(args.totalBytes / args.fileCount);
  args.durabilityBytes = Math.floor(args.totalBytes / args.durabilityFiles);
  return args;
}

function effectiveThreadPool() {
  const raw = Number(process.env.UV_THREADPOOL_SIZE);
  if (Number.isInteger(raw) && raw >= 1) return { size: raw, source: 'UV_THREADPOOL_SIZE env' };
  return { size: 4, source: 'libuv default (UV_THREADPOOL_SIZE unset)' };
}

async function collectEnvironment() {
  const pool = effectiveThreadPool();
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
    uvThreadpoolSize: pool.size,
    uvThreadpoolSource: pool.source,
  };
}

// --- IO helpers --------------------------------------------------------------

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

async function readStreamFully(filePath, chunkBytes) {
  let total = 0;
  const stream = fs.createReadStream(filePath, { highWaterMark: chunkBytes });
  for await (const chunk of stream) total += chunk.length;
  return total;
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

// --- Scenario runner ----------------------------------------------------------

async function runScenario(spec, args) {
  const scenario = {
    id: spec.id,
    label: spec.label,
    group: spec.group,
    bytes: spec.bytes,
    params: spec.params ?? {},
    runs: [],
    stats: null,
    notes: spec.notes ?? [],
  };

  for (let w = 0; w < args.warmup; w++) {
    await spec.run(`warm${w}`);
    if (spec.cleanup) await spec.cleanup().catch(() => {});
  }

  for (let i = 0; i < args.iterations; i++) {
    const t0 = performance.now();
    await spec.run(`run${i}`);
    const t1 = performance.now();
    scenario.runs.push({ ms: round(t1 - t0, 3), bytes: spec.bytes });
    if (spec.cleanup) await spec.cleanup().catch(() => {});
  }

  scenario.stats = summarize(scenario.runs.map((r) => r.ms));
  return scenario;
}

// --- Groups -------------------------------------------------------------------

async function runChunkGroup(args, dir) {
  const buffer = makeBuffer(args.totalBytes, 'mixed', 20260105);
  const sourcePath = path.join(dir, 'chunk-source.bin');
  await fsp.writeFile(sourcePath, buffer);

  const scenarios = [];
  for (const kb of args.chunkSizesKB) {
    const chunkBytes = Math.min(kb * 1024, args.totalBytes);
    const tag = `${kb}KiB`;

    scenarios.push(
      await runScenario(
        {
          id: `chunk-write-stream-${tag}`,
          label: `chunked write stream, ${tag}`,
          group: 'chunk',
          bytes: args.totalBytes,
          params: { chunkKB: kb, chunkBytes },
          run: () => writeStreamBackpressure(path.join(dir, `ws-${kb}.bin`), buffer, chunkBytes),
          cleanup: () => fsp.rm(path.join(dir, `ws-${kb}.bin`), { force: true }),
        },
        args,
      ),
    );

    scenarios.push(
      await runScenario(
        {
          id: `chunk-write-fd-${tag}`,
          label: `FileHandle.write loop, ${tag}`,
          group: 'chunk',
          bytes: args.totalBytes,
          params: { chunkKB: kb, chunkBytes },
          run: () => writeFileDescriptor(path.join(dir, `fd-${kb}.bin`), buffer, chunkBytes),
          cleanup: () => fsp.rm(path.join(dir, `fd-${kb}.bin`), { force: true }),
        },
        args,
      ),
    );

    scenarios.push(
      await runScenario(
        {
          id: `chunk-read-stream-${tag}`,
          label: `chunked read stream, ${tag}`,
          group: 'chunk',
          bytes: args.totalBytes,
          params: { chunkKB: kb, chunkBytes },
          run: () => readStreamFully(sourcePath, chunkBytes),
        },
        args,
      ),
    );
  }

  await fsp.rm(sourcePath, { force: true });
  return scenarios;
}

async function runConcurrencyGroup(args, dir, environment) {
  const fileBuffer = makeBuffer(args.fileBytes, 'mixed', 20260107);
  const filePaths = Array.from({ length: args.fileCount }, (_, i) =>
    path.join(dir, `batch-file-${String(i).padStart(3, '0')}.bin`),
  );

  // Pre-create the batch files (untimed) so read scenarios have data and the
  // write scenarios overwrite fixed paths.
  await runPool(filePaths, 16, async (filePath) => {
    await fsp.writeFile(filePath, fileBuffer);
  });

  const totalBytes = args.fileBytes * args.fileCount;
  const scenarios = [];

  for (const concurrency of args.concurrencyLevels) {
    scenarios.push(
      await runScenario(
        {
          id: `batch-write-c${concurrency}`,
          label: `parallel batch write, concurrency ${concurrency}`,
          group: 'concurrency',
          bytes: totalBytes,
          params: {
            concurrency,
            fileCount: args.fileCount,
            fileBytes: args.fileBytes,
            uvThreadpool: environment.uvThreadpoolSize,
          },
          run: () =>
            runPool(filePaths, concurrency, (filePath) => fsp.writeFile(filePath, fileBuffer)),
        },
        args,
      ),
    );

    scenarios.push(
      await runScenario(
        {
          id: `batch-read-c${concurrency}`,
          label: `parallel batch read, concurrency ${concurrency}`,
          group: 'concurrency',
          bytes: totalBytes,
          params: {
            concurrency,
            fileCount: args.fileCount,
            fileBytes: args.fileBytes,
            uvThreadpool: environment.uvThreadpoolSize,
          },
          run: () => runPool(filePaths, concurrency, (filePath) => fsp.readFile(filePath)),
        },
        args,
      ),
    );
  }

  return scenarios;
}

async function runDurabilityGroup(args, dir) {
  const buffer = makeBuffer(args.durabilityBytes, 'mixed', 20260109);
  const filePaths = Array.from({ length: args.durabilityFiles }, (_, i) =>
    path.join(dir, `dur-file-${String(i).padStart(3, '0')}.bin`),
  );
  const totalBytes = args.durabilityBytes * args.durabilityFiles;

  const policies = [
    {
      id: 'durability-buffered',
      policy: 'buffered',
      run: async () => {
        for (const filePath of filePaths) await fsp.writeFile(filePath, buffer);
      },
    },
    {
      id: 'durability-fsync-each',
      policy: 'fsync-per-file',
      run: async () => {
        for (const filePath of filePaths) {
          const handle = await fsp.open(filePath, 'w');
          try {
            await handle.writeFile(buffer);
            await handle.sync();
          } finally {
            await handle.close();
          }
        }
      },
    },
    {
      id: 'durability-fsync-batch',
      policy: 'fsync-batch',
      run: async () => {
        const handles = [];
        try {
          for (const filePath of filePaths) {
            const handle = await fsp.open(filePath, 'w');
            handles.push(handle);
            await handle.writeFile(buffer);
          }
          // Flush after all writes are issued, then close.
          for (const handle of handles) await handle.sync();
        } finally {
          for (const handle of handles) await handle.close().catch(() => {});
        }
      },
    },
  ];

  const scenarios = [];
  for (const policy of policies) {
    scenarios.push(
      await runScenario(
        {
          id: policy.id,
          label: `durability policy: ${policy.policy}`,
          group: 'durability',
          bytes: totalBytes,
          params: { policy: policy.policy, fileCount: args.durabilityFiles },
          run: policy.run,
        },
        args,
      ),
    );
  }
  return scenarios;
}

// --- Child process for elevated UV pool --------------------------------------

function spawnThreadPoolChild(args, childOut) {
  return new Promise((resolve, reject) => {
    const scriptPath = fileURLToPath(import.meta.url);
    const forwarded = process.argv
      .slice(2)
      .filter((a) => a !== '--child-concurrency' && a !== '--child-out');
    const childArgs = [
      scriptPath,
      '--child-concurrency',
      '--child-out',
      childOut,
      ...forwarded,
    ];
    const child = spawn(process.execPath, childArgs, {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, UV_THREADPOOL_SIZE: String(args.uvThreadpool) },
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`UV pool child process exited with code ${code}`));
    });
  });
}

// --- Main ---------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv);
  const startedAt = new Date().toISOString();
  const experimentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const repoRoot = path.resolve(experimentDir, '..', '..');
  const runtimeDir = path.join(repoRoot, 'data', 'runtime', EXPERIMENT);
  const resultsDir = path.join(experimentDir, 'results');
  const chunkDir = path.join(runtimeDir, 'chunk');
  const batchDir = path.join(runtimeDir, 'batch');
  const durabilityDir = path.join(runtimeDir, 'durability');

  await fsp.mkdir(chunkDir, { recursive: true });
  await fsp.mkdir(batchDir, { recursive: true });
  await fsp.mkdir(durabilityDir, { recursive: true });
  if (!args.childConcurrency) await fsp.mkdir(resultsDir, { recursive: true });

  const environment = await collectEnvironment();

  // Child mode: only the concurrency group, under the inherited UV pool.
  if (args.childConcurrency) {
    const scenarios = await runConcurrencyGroup(args, batchDir, environment);
    const payload = {
      schema: SCHEMA,
      experiment: EXPERIMENT,
      environment,
      parameters: { concurrencyLevels: args.concurrencyLevels, fileCount: args.fileCount },
      scenarios,
    };
    await fsp.writeFile(args.childOut, JSON.stringify(payload, null, 2));
    log(`child concurrency sweep written to ${args.childOut}`);
    return;
  }

  log('chunk-size group...');
  const chunkScenarios = await runChunkGroup(args, chunkDir);
  log('concurrency group (default pool)...');
  const concurrencyScenarios = await runConcurrencyGroup(args, batchDir, environment);
  log('durability group...');
  const durabilityScenarios = await runDurabilityGroup(args, durabilityDir);

  let uvScenarios = [];
  if (args.compareThreadpool) {
    const childOut = path.join(runtimeDir, `child-uv${args.uvThreadpool}.json`);
    await fsp.rm(childOut, { force: true });
    log(`concurrency group (UV_THREADPOOL_SIZE=${args.uvThreadpool} child)...`);
    await spawnThreadPoolChild(args, childOut);
    const childResult = JSON.parse(await fsp.readFile(childOut, 'utf8'));
    uvScenarios = childResult.scenarios.map((s) => ({
      ...s,
      id: `${s.id}-uv${args.uvThreadpool}`,
      group: 'concurrency-uv',
      notes: [
        ...(s.notes ?? []),
        `child process with UV_THREADPOOL_SIZE=${args.uvThreadpool}`,
      ],
    }));
  }

  const scenarios = [
    ...chunkScenarios,
    ...concurrencyScenarios,
    ...uvScenarios,
    ...durabilityScenarios,
  ];

  const finishedAt = new Date().toISOString();
  const result = {
    schema: SCHEMA,
    experiment: EXPERIMENT,
    experimentVersion: EXPERIMENT_VERSION,
    startedAt,
    finishedAt,
    environment,
    parameters: {
      totalMB: args.totalMB,
      totalBytes: args.totalBytes,
      iterations: args.iterations,
      warmup: args.warmup,
      chunkSizesKB: args.chunkSizesKB,
      concurrencyLevels: args.concurrencyLevels,
      fileCount: args.fileCount,
      fileBytes: args.fileBytes,
      durabilityFiles: args.durabilityFiles,
      durabilityBytes: args.durabilityBytes,
      uvThreadpool: args.uvThreadpool,
      compareThreadpool: args.compareThreadpool,
    },
    scenarios,
  };

  const markdown = buildMarkdown(result);
  if (args.save) {
    const base = `${EXPERIMENT}-${process.platform}-${process.arch}`;
    await fsp.writeFile(path.join(resultsDir, `${base}.json`), JSON.stringify(result, null, 2));
    await fsp.writeFile(path.join(resultsDir, `${base}.md`), markdown);
    log(`saved results/${base}.json and .md`);
  }
  process.stdout.write(`${markdown}\n`);
}

main().catch((error) => {
  console.error(`[${EXPERIMENT}] benchmark failed:`, error);
  process.exitCode = 1;
});
