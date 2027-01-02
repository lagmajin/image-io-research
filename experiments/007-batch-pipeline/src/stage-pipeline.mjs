// Experiment 007 v2 — stage overlap: read → decode → encode → write.
//
// The batch is split into four stages that run at the same time. Each stage
// has a fixed number of workers. The stages are joined by bounded queues: a
// worker waits before it hands its result to a full queue, so at most
// `opt.queue` items wait in each queue and the slowest stage (the encoder)
// never piles up unbounded work.
//
//   read   : fsp.readFile(input) -> Buffer
//   decode : sharp(buffer, { failOn: 'error' }).raw().toBuffer({ resolveWithObject: true })
//   encode : sharp(raw, { raw: { width, height, channels } }).<format>(setting).toBuffer()
//   write  : fsp.writeFile(output, encoded)
//
// sharp ships its own libvips copy, so a sharp pipeline that takes a file path
// (toFile) cannot be split into decode and encode. The stages use raw pixel
// buffers between them instead. "decoded" is therefore an uncompressed RGB
// buffer in memory, not a decoded image file.
//
// Work sharing (per-job order): each stage reads from a bounded queue. Items
// in the queue are in job order, and a queue may hold at most `opt.queue`
// items, so the stages overlap by up to `opt.queue` jobs. With `queue` = p
// (the number of encode workers) the encoder never waits: when encoder
// worker w finishes job k it needs job k + 1, which is already at the head
// of its queue because the decoder read it ahead.
//
// Timing: a job's latency runs from when the read stage starts it to when the
// write stage finishes it.

import { performance } from 'node:perf_hooks';
import fsp from 'node:fs/promises';
import sharp from 'sharp';
import { applySetting } from './settings.mjs';

/** Small async FIFO queue with a capacity. put() waits when the queue is full. */
export class BoundedQueue {
  constructor(capacity) {
    this.capacity = capacity;
    this.items = [];
    this.putWaiters = [];
    this.getWaiters = [];
  }

  put(item) {
    if (this.getWaiters.length > 0) {
      const resolve = this.getWaiters.shift();
      resolve(item);
      return Promise.resolve();
    }
    if (this.items.length < this.capacity) {
      this.items.push(item);
      return Promise.resolve();
    }
    return new Promise((resolve) => this.putWaiters.push({ item, resolve }));
  }

  get() {
    if (this.items.length > 0) {
      const value = this.items.shift();
      const waiter = this.putWaiters.shift();
      if (waiter) {
        this.items.push(waiter.item);
        waiter.resolve();
      }
      return Promise.resolve(value);
    }
    return new Promise((resolve) => this.getWaiters.push(resolve));
  }
}

/**
 * Run one export batch through four overlapped stages.
 * @param {Array<{input: string, output: string}>} jobs
 * @param {object} setting codec setting descriptor (settings.mjs)
 * @param {{read:number, decode:number, encode:number, write:number, queue:number}} opt
 * @returns {Promise<{latencies:number[], bytes:number[], stageMs:object, waitMs:object}>}
 */
export async function runStagePipeline(jobs, setting, opt) {
  const NAMES = ['read', 'decode', 'encode', 'write'];
  const NEXT = { read: 'decode', decode: 'encode', encode: 'write', write: null };
  const n = jobs.length;
  const latencies = new Array(n);
  const bytes = new Array(n);
  // Per-stage busy time: the time the workers of each stage are occupied.
  // Summed over the stage's workers, so it can exceed the batch wall time.
  const stageMs = Object.fromEntries(NAMES.map((name) => [name, 0]));
  // Time workers spent waiting for space in their output queue.
  const waitMs = Object.fromEntries(NAMES.map((name) => [name, 0]));
  // Per-job busy time at each stage, for the latency breakdown.
  const stagePerJob = Object.fromEntries(NAMES.map((name) => [name, new Array(n)]));
  const queue = {
    decode: new BoundedQueue(opt.queue),
    encode: new BoundedQueue(opt.queue),
    write: new BoundedQueue(opt.queue),
  };
  const nextIndex = Object.fromEntries(NAMES.map((name) => [name, 0]));

  const work = {
    read: async (job) => {
      const buffer = await fsp.readFile(job.input);
      return { ...job, buffer };
    },
    decode: async (job) => {
      const { data, info } = await sharp(job.buffer, { failOn: 'error' })
        .raw()
        .toBuffer({ resolveWithObject: true });
      return { ...job, buffer: null, data, width: info.width, height: info.height, channels: info.channels };
    },
    encode: async (job) => {
      const encoded = await applySetting(
        sharp(job.data, { raw: { width: job.width, height: job.height, channels: job.channels } }),
        setting,
      ).toBuffer();
      return { ...job, data: null, encoded };
    },
    write: async (job) => {
      await fsp.writeFile(job.output, job.encoded);
      latencies[job.index] = performance.now() - job.tStart;
      bytes[job.index] = job.encoded.length;
    },
  };

  const worker = (name) => async () => {
    const nextName = NEXT[name];
    while (true) {
      const index = nextIndex[name];
      if (index >= n) break;
      nextIndex[name] += 1;
      const job = name === 'read'
        ? { ...jobs[index], index, tStart: performance.now() }
        : await queue[name].get();
      const t0 = performance.now();
      const out = await work[name](job);
      const t1 = performance.now();
      stageMs[name] += t1 - t0;
      stagePerJob[name][job.index] = t1 - t0;
      if (nextName) {
        await queue[nextName].put(out);
        waitMs[name] += performance.now() - t1;
      }
    }
  };

  await Promise.all(
    NAMES.flatMap((name) => Array.from({ length: opt[name] }, () => worker(name)())),
  );

  return { latencies, bytes, stageMs, waitMs, stagePerJob };
}
