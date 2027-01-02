# Experiment 007 — batch export pipeline comparison

Generated: 2027-01-02T08:07:44.859Z  
Schema: `image-io-research/bench-result/v1`

## Environment

- Runtime: Node v24.14.0 (win32/x64), worker_threads available
- CPU: 13th Gen Intel(R) Core(TM) i7-13700KF — 24 logical cores
- Memory: 31.9 GiB
- sharp 0.35.6 / libvips 8.18.8
- Corpus: kodak — 24 images; iterations per scenario: 7
- Every job is a full file → decode → encode → file export; output is deleted after each scenario.

## Results

## Stage overlap vs current pipeline

| Codec | Architecture | Workers / concurrency | Queue | Batch median ms | Images/s | Per-image p50 ms | p95 ms | RSS MiB |
|---|---|---|---:|---:|---:|---:|---:|---:|
| jpeg-q75 | current | images in flight=4 | - | 85.50 | 280.71 | 13.53 | 15.50 | 155 |
| jpeg-q75 | overlap | read=1, decode=1, encode=4, write=1 | 4 | 138.24 | 173.62 | 36.63 | 40.45 | 158 |

`current` is the v2 4-images-in-flight setup (async sharp toFile on the main thread, codec threads at the default).
`overlap` is the stage pipeline: read → decode → encode → write, with bounded queues and one worker pool per stage.
For `overlap` rows the per-image latency runs from when the read stage starts a job to when the write stage finishes it.

Per-stage time per job (one sample per job per measured batch):

| Codec | Stage | Jobs | p50 ms | p95 ms | Mean ms |
|---|---|---:|---:|---:|---:|
| jpeg-q75 | read | 168 | 0.72 | 1.08 | 0.89 |
| jpeg-q75 | decode | 168 | 5.40 | 6.56 | 5.47 |
| jpeg-q75 | encode | 168 | 2.89 | 3.97 | 3.05 |
| jpeg-q75 | write | 168 | 0.31 | 0.58 | 0.41 |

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
