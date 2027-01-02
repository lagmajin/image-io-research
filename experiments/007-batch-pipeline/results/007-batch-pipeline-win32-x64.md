# Experiment 007 — batch export pipeline comparison

Generated: 2027-01-02T05:28:32.794Z  
Schema: `image-io-research/bench-result/v1`

## Environment

- Runtime: Node v24.14.0 (win32/x64), worker_threads available
- CPU: 13th Gen Intel(R) Core(TM) i7-13700KF — 24 logical cores
- Memory: 31.9 GiB
- sharp 0.35.6 / libvips 8.18.8
- Corpus: kodak — 24 images; iterations per scenario: 2
- Every job is a full file → decode → encode → file export; output is deleted after each scenario.

## Results

### Codec: `jpeg-q75`

| Architecture | Image concurrency | sharp threads | Batch median ms | Images/s | Output MiB/s | Per-image p50 ms | p95 ms | RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| serial, libvips default threads | 1 | default (all cores) | 402.17 | 59.68 | 3.76 | 16.83 | 19.02 | 61 |
| serial, sharp.concurrency(1) | 1 | 1 | 329.43 | 72.85 | 4.59 | 13.59 | 15.75 | 61 |
| main-thread pool, c=2 | 2 | 1 | 177.26 | 135.40 | 8.53 | 14.28 | 17.54 | 61 |
| main-thread pool, c=4 | 4 | 1 | 94.32 | 254.46 | 16.03 | 15.47 | 17.32 | 62 |
| main-thread pool, c=8 | 8 | 1 | 93.24 | 257.40 | 16.22 | 29.82 | 32.58 | 63 |
| worker pool, c=2 | 2 | 1 | 161.88 | 148.25 | 9.34 | 12.99 | 15.61 | 84 |
| worker pool, c=4 | 4 | 1 | 87.45 | 274.44 | 17.29 | 14.22 | 16.14 | 105 |
| worker pool, c=8 | 8 | 1 | 86.06 | 278.88 | 17.57 | 26.86 | 31.86 | 145 |

### Codec: `avif-q55-e4`

| Architecture | Image concurrency | sharp threads | Batch median ms | Images/s | Output MiB/s | Per-image p50 ms | p95 ms | RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| serial, libvips default threads | 1 | default (all cores) | 4671.04 | 5.14 | 0.18 | 194.32 | 238.52 | 92 |
| serial, sharp.concurrency(1) | 1 | 1 | 29870.44 | 0.80 | 0.03 | 1198.62 | 1518.81 | 76 |
| main-thread pool, c=2 | 2 | 1 | 15833.41 | 1.52 | 0.05 | 1238.36 | 1544.73 | 82 |
| main-thread pool, c=4 | 4 | 1 | 8097.43 | 2.96 | 0.10 | 1263.97 | 1578.24 | 69 |
| main-thread pool, c=8 | 8 | 1 | 8058.65 | 2.98 | 0.10 | 2521.07 | 2940.21 | 93 |
| worker pool, c=2 | 2 | 1 | 15456.70 | 1.55 | 0.05 | 1195.22 | 1497.73 | 79 |
| worker pool, c=4 | 4 | 1 | 8108.76 | 2.96 | 0.10 | 1256.44 | 1594.53 | 117 |
| worker pool, c=8 | 8 | 1 | 8081.61 | 2.97 | 0.10 | 2564.52 | 2886.53 | 115 |

## How to read this

- **Batch time** is the wall time to export the whole corpus; **images/s** is the
  primary throughput metric. Per-image p50/p95 come from timings reported for each export.
- `serial-mt` exports one image at a time but leaves libvips at its default thread
  count, so a single AVIF encode can already use many cores.
- `main-pool` runs N exports concurrently as async tasks with `sharp.concurrency(1)`
  so parallelism comes from images rather than codec-internal threads.
- `worker-pool` runs the same N-way queue inside N `worker_threads`, each with
  `sharp.concurrency(1)`, testing whether moving orchestration/native work off the main
  thread improves throughput or just adds overhead.
- All numbers are warm-cache and local-disk; output writes are tiny relative to
  codec time for these settings, so this is primarily a **codec scheduling** result.
- Worker RSS includes the whole process (workers share the address-space metric).
