// Worker thread for experiment 007.
// Receives one export job at a time, runs the full sharp pipeline
// (file -> decode -> encode -> file) and reports timing/bytes back.

import { parentPort, workerData } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import { applySetting } from './settings.mjs';

sharp.cache(false);
if (workerData?.sharpConcurrency) {
  sharp.concurrency(workerData.sharpConcurrency);
}

parentPort.on('message', async (job) => {
  const started = performance.now();
  try {
    const info = await applySetting(sharp(job.input, { failOn: 'error' }), job.setting).toFile(
      job.output,
    );
    parentPort.postMessage({
      id: job.id,
      ok: true,
      ms: performance.now() - started,
      bytes: info.size,
    });
  } catch (error) {
    parentPort.postMessage({
      id: job.id,
      ok: false,
      error: error?.message ? String(error.message).slice(0, 300) : String(error),
    });
  }
});

// Signal that the worker module (and sharp) has loaded, so the parent can
// exclude thread/module startup from timed batches.
parentPort.postMessage({ ready: true });
