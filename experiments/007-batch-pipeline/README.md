# 007 — Batch export pipeline: serial vs main-thread pool vs worker pool

**Question.** When exporting a whole folder of images to compressed formats,
which concurrency architecture gives the best images/s — serial processing
with the codec's own threading, a main-thread async pool, or a
`worker_threads` pool — and do workers actually help when the codec is
already native and asynchronous?

This is the end-to-end "read → decode → encode → write" batch experiment that
ties together [001](../001-node-io-baseline/), [005](../005-io-sweep/) and
[006](../006-corpus-codec/).

## Architectures

For each codec (`jpeg-q75` and `avif-q55-e4`) and the Kodak corpus
(24 images by default):

| ID prefix | Architecture | Image concurrency | libvips/sharp threads |
|---|---|---:|---:|
| `serial-mt` | one image at a time | 1 | default (all cores) |
| `serial-t1` | one image at a time | 1 | 1 |
| `main-cN` | N concurrent async exports on the main thread | N = 2, 4, 8 | 1 |
| `worker-cN` | N long-lived `worker_threads`, one job each | N = 2, 4, 8 | 1 per worker |

- Pool scenarios pin `sharp.concurrency(1)` so parallelism comes from
  **images**, avoiding N codecs × all-core threads oversubscription.
- `serial-mt` keeps libvips' default thread pool, representing the "let the
  codec parallelize a single image" strategy.
- Workers are started and warmed **before** timing; each scenario then runs
  `--iterations` full-corpus batches. Per-image latency is reported in
  addition to total batch wall time.
- Outputs are written to the git-ignored `data/runtime/007-batch-pipeline/`
  and deleted after each scenario; only timings and sizes are committed.

## Run

```bash
# requires the Kodak corpus for the default full run:
node scripts/fetch-corpus.mjs --update-manifest

cd experiments/007-batch-pipeline
npm install
npm run bench          # Kodak 24 images, 2 iterations
npm run smoke          # 4 synthetic images, 1 iteration, no result files
```

Flags:

```text
--source kodak|synthetic
--images N             limit image count
--iterations N         full-corpus batches per scenario (default 2)
--concurrency 2,4,8    pool sizes to test
--no-save
--smoke
```

From the repo root: `npm run bench:007` (after installing here).

## Output

```
results/007-batch-pipeline-<platform>-<arch>.json
results/007-batch-pipeline-<platform>-<arch>.md
```

Each scenario records batch median/min/mean/p95, images/s, output MiB/s,
per-image latency p50/p95, total output bytes and process RSS.

## How to interpret

- This is primarily a **codec scheduling** result: at these resolutions the
  compressed writes are tiny and page-cache backed, matching experiment 002's
  encode-dominance finding.
- For **fast codecs** (JPEG), image-level pools should scale near-linearly
  and worker pools should roughly match the main-thread pool — sharp/libvips
  already runs native work off the JS thread, so workers mostly add startup
  and messaging overhead.
- For **slow, multithreaded codecs** (AVIF), codec-internal threading
  (`serial-mt`) can beat image-level pools pinned to one thread each. The
  optimum is a joint choice of *image concurrency × codec threads*, not
  either knob alone.
- The experiment deliberately does **not** overlap distinct stages
  (read/decode/encode/write) with bounded queues yet; each job runs the whole
  pipeline. Stage-level overlap and a tuned `UV_THREADPOOL_SIZE` are a
  planned v2.

## Next

- Joint sweep of image concurrency × `sharp.concurrency`.
- Stage pipeline with bounded queues and prefetch.
- Add WebP/PNG and a screen/graphics corpus.
- Compare against a native C++ batch exporter (experiments 003/004).
