# Fifth-round findings — AVIF pinned codec threads at 4 images in flight (007 v2)

Date: 2027-01-02
Machine: Windows 11, i7-13700KF (16 P/E cores, 24 logical), 32 GiB, NVMe,
Node v24.14.0, sharp 0.35.6 / libvips 8.18.8.
Workload: Kodak 24 images (768×512 / 512×768), warm cache, 5 full-corpus
batches per row, medians reported.

Result: [`../../experiments/007-batch-pipeline/results/007-batch-pipeline-grid-threads-win32-x64.md`](../../experiments/007-batch-pipeline/results/007-batch-pipeline-grid-threads-win32-x64.md)

All numbers below come from **one measurement session** on 2027-01-02
(07:35:13Z → 07:36:04Z). Each row used the fixed setup: the thread count was
set before the first sharp call, and the warm-up used the same 24 images at
the same concurrency. One thread count cannot change inside one process, so
each row is its own process run, one after the other.

## 1. AVIF q55 effort 4, 4 images in flight, varying codec threads

| Codec threads | Batch median ms | Batch runs ms (5) | Images/s | Per-image p50 ms | p95 ms | RSS MiB |
|---:|---:|---|---:|---:|---:|---:|
| 6 | 2384 | 2384, 2371, 2407, 2367, 2405 | 10.07 | 382 | 468 | 172 |
| 12 | 1974 | 2007, 1974, 1906, 1940, 1978 | 12.16 | 303 | 437 | 136 |
| 24 (same as default) | 1948 | 1925, 1948, 1918, 1957, 2077 | 12.32 | 314 | 472 | 140 |
| default (24) | 2101 | 1926, 1956, 2158, 2101, 2198 | 11.42 | 321 | 514 | 137 |

- **6 threads is clearly slower: 2384 ms, 22 % slower than 24 threads.** With
  4 images × 6 threads = 24 threads, the encoder never has more than 24
  active threads, so the 4 images time-share the cores. All 5 runs of the
  6-thread row are slower than every run of the 12- and 24-thread rows.
- **12 threads and 24 threads are almost the same: 1974 vs 1948 ms (1.3 %).**
  Both are faster than the earlier default-threads run at 4 images (1757 ms),
  so the difference between 12 and 24 is smaller than the run-to-run spread.
- **The default row in this session (2101 ms) is slower than 24 fixed at
  start (1948 ms) and has a wider spread (1926–2198 ms).** The default pool is
  also 24 threads, so treat 24 and default as equal. The difference is noise,
  not a real effect.
- RSS: the 6-thread row peaked at 172 MiB, the other rows at 136–140 MiB.
- Output bytes differ a little between rows (882073 for 6 threads, 887383 for
  12, 893809 for 24/default). Libvips uses a different thread count in the
  encoder, so the output is not always byte-identical.

## 2. What changed from the earlier v2 numbers

The earlier v2 grid had two setup faults:

1. The codec thread count was set per scenario, after sharp had already been
   called. Libvips builds its thread pool at the first call, so rows that
   asked for 12 or 6 threads did not really use that count.
2. The warm-up for the main-thread rows was one small 96×64 image at
   concurrency 1. Measured rows used 24 images and N-way concurrency.

The earlier grid tables are withdrawn. The numbers in section 1 are the
first valid measurement of pinned codec threads.

## 3. Rule

1. On this 24-thread CPU, use about **4 images in flight**. 3 to 6 images
   reach the same plateau (~1.5–1.6× the serial default).
2. **Do not pin codec threads low.** 6 threads per image cost 22 % at 4
   images. 12 threads is close to the default (24) but not better.
3. Leave the codec at its default thread count. It is the simplest setting
   and it is within noise of the best pinned value.
4. If per-image latency matters, pick a smaller image pool at the knee, not
   more threads per image: throughput is the same and p95 is lower.

## 4. Code changes (007 v2)

- `--threads N` sets `sharp.concurrency` before the first sharp call and
  checks that the value took effect (0 = library default, 24).
- `--grid-only` now requires `--threads`, so one process uses one fixed
  thread count.
- `--grid "CxT,..."` rows must use the same thread count as `--threads`.
- The warm-up for main-thread rows runs the same images, at the same
  concurrency, through the same file → decode → encode → file path.
- The grid JSON records `parameters.fixedThreads` and `runGroups` (one entry
  per process run). Rows from different processes cannot be produced by one
  command, so the result file is joined from the per-process outputs.
- v1 scenarios (no `--grid-only`) keep their old behaviour and files.

Reproduce one row (run once per thread count):

```bash
cd experiments/007-batch-pipeline
node src/bench.mjs --source kodak --iterations 5 --codecs avif-q55-e4 \
  --grid 4x6 --grid-only --threads 6
```

## 5. Caveats and next

- 24 small images, warm cache, one CPU, one codec (AVIF q55 effort 4), 4
  images in flight only. JPEG and other image counts were not tested.
- Each row is a separate process started a few seconds after the one before
  it. The machine was otherwise idle. The default row was last and had the
  widest spread.
- Run-to-run spread on batch median is 1–6 % per row, but two rows of the
  same setting in different sessions differed by up to 8 % (1757 vs 1901 ms
  at different image counts is not the same test). Treat a 5 % difference
  between rows as noise.
- No stage overlap yet (bounded read → decode → encode → write queues).
- The native D lane (003/004) is the next place to test these rules without
  the libuv/sharp layer.
