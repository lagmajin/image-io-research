# Experiment 007 — batch export pipeline comparison

Generated: 2027-01-02T07:35:51.998Z  
Schema: `image-io-research/bench-result/v1`

## Environment

- Runtime: Node v24.14.0 (win32/x64), worker_threads available
- CPU: 13th Gen Intel(R) Core(TM) i7-13700KF — 24 logical cores
- Memory: 31.9 GiB
- sharp 0.35.6 / libvips 8.18.8
- Corpus: kodak — 24 images; iterations per scenario: 5
- Every job is a full file → decode → encode → file export; output is deleted after each scenario.

## Results

### Joint grid: image concurrency × codec threads

| Codec | Images in flight | Codec threads | Batch median ms | Images/s | Per-image p50 ms | p95 ms | RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|
| avif-q55-e4 | 4 | 12 | 1974.25 | 12.16 | 303.34 | 437.41 | 136 |
| avif-q55-e4 | 4 | 24 | 1948.44 | 12.32 | 313.63 | 471.70 | 140 |
| avif-q55-e4 | 4 | 6 | 2383.83 | 10.07 | 381.92 | 468.25 | 172 |
| avif-q55-e4 | 4 | default (all cores) | 2101.36 | 11.42 | 321.29 | 513.70 | 137 |

Every grid row is a main-thread async pool of N exports. Codec threads are fixed with `sharp.concurrency(threads)` before the first sharp call (0 = libvips default).

One thread count cannot change inside a process, so each thread count is one process run right after the other:

- `--threads 0`: 2027-01-02T07:35:52.206Z → 2027-01-02T07:36:04.528Z (grid-c4-tmt__avif-q55-e4)
- `--threads 6`: 2027-01-02T07:35:13.402Z → 2027-01-02T07:35:27.846Z (grid-c4-t6__avif-q55-e4)
- `--threads 12`: 2027-01-02T07:35:28.108Z → 2027-01-02T07:35:40.054Z (grid-c4-t12__avif-q55-e4)
- `--threads 24`: 2027-01-02T07:35:40.272Z → 2027-01-02T07:35:51.998Z (grid-c4-t24__avif-q55-e4)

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
