# Third-round findings — batch export architecture (serial vs pool vs workers)

Date: 2027-01-02
Machine: Windows 11, i7-13700KF (16C/24T), 32 GiB, NVMe, Node v24.14.0,
sharp 0.35.6 / libvips 8.18.8.
Workload: Kodak 24 images (768×512 / 512×768), warm cache, 2 full-corpus
batches per scenario; medians reported.

Result: [`../../experiments/007-batch-pipeline/results/007-batch-pipeline-win32-x64.md`](../../experiments/007-batch-pipeline/results/007-batch-pipeline-win32-x64.md)

This experiment measures the complete **file → decode → encode → file**
batch path and answers the scheduling question from experiments 005/006.

## 1. Fast codec (JPEG q75): image-level pools win ~3.8×; workers barely help

24-image batch:

| Architecture | Batch median | Images/s | vs serial-t1 | RSS |
|---|---:|---:|---:|---:|
| serial, libvips default threads | 402 ms | 59.7 | 0.82× | 61 MiB |
| serial, `concurrency(1)` | 329 ms | 72.9 | 1.00× | 61 MiB |
| main pool c=2 | 177 ms | 135 | 1.85× | 61 MiB |
| main pool c=4 | 94 ms | 254 | **3.49×** | 62 MiB |
| main pool c=8 | 93 ms | 257 | 3.53× | 63 MiB |
| worker pool c=2 | 162 ms | 148 | 2.03× | 84 MiB |
| worker pool c=4 | 87 ms | 274 | **3.76×** | 105 MiB |
| worker pool c=8 | 86 ms | 279 | **3.83×** | 145 MiB |

- Four concurrent exports already saturate the useful parallelism; c=8 gives
  almost no extra throughput while per-image p95 roughly doubles
  (~16 ms → ~30 ms) from queue/contention.
- **Workers are not worth it for sharp pipelines**: throughput matches the
  main-thread pool (within run-to-run noise; ~5–8 % at c=4) but RSS rises
  from ~62 MiB to 105–145 MiB because each worker loads its own sharp/libvips.
  Native codec work and file IO already run off the JS event loop, so moving
  orchestration to workers adds messaging and memory, not speed.
- Surprisingly, `serial-mt` (libvips all-core threads) was slightly **slower**
  than `serial-t1` for JPEG: a fast encoder does not benefit from intra-image
  threading and only pays synchronization overhead.

## 2. Slow multithreaded codec (AVIF q55 effort 4): codec-internal parallelism wins

| Architecture | Batch median | Images/s | vs serial-t1 |
|---|---:|---:|---:|
| **serial-mt (default threads)** | **4671 ms** | **5.14** | **6.39×** |
| serial, `concurrency(1)` | 29 870 ms | 0.80 | 1.00× |
| main pool c=2 (1 thread/codec) | 15 833 ms | 1.52 | 1.89× |
| main pool c=4 | 8 097 ms | 2.96 | 3.69× |
| main pool c=8 | 8 059 ms | 2.98 | 3.71× |
| worker pool c=4 | 8 109 ms | 2.96 | 3.68× |
| worker pool c=8 | 8 082 ms | 2.97 | 3.70× |

- Pinning each AVIF encode to one thread is catastrophic (~1.2 s/image vs
  ~0.19 s with libvips/aom multithreading), and image-level pools recover
  only part of it: c=4–8 plateaus at ~8.1 s for the batch.
- **One image at a time with codec threading (`serial-mt`, 4.7 s) beats every
  image-pool configuration** (best ~8.1 s) for AVIF on this 24-core machine.
- Again, main pools and worker pools are effectively identical; workers add
  RSS without throughput.
- c=8 AVIF shows severe per-image tail latency (p95 ≈ 2.9 s) because eight
  single-threaded encodes time-share cores — batch throughput is flat past
  c=4 but individual images wait much longer.

## 3. The rule that emerges

Parallelism has **two axes**, and they must be chosen jointly:

```
total parallelism ≈ imageConcurrency × codecThreads
```

- **Fast codecs (JPEG)**: codec threading ≈ useless; set codec threads to 1
  and use an image pool sized roughly to physical cores / encoder cost
  (here c=4 was the knee for 768×512 JPEG; higher c helped little).
- **Slow codecs (AVIF)**: intra-codec threading matters enormously. The
  winning configuration is *fewer concurrent images × more threads per
  codec* — serial-mt was best here, but a hybrid (e.g. 2–4 images × a bounded
  thread count each) may win on other core counts and is the key v2 sweep.
- **Do not add worker_threads just to "use all cores"** when the codec is
  native and async: measure first. Here they matched the async pool while
  multiplying memory.

## 4. IO was not the bottleneck

Output files are tens of KiB (JPEG) to ~30 KiB (AVIF) per image; even 24
files are < 1.5 MiB per batch, consistent with experiments 002/006 showing
encode time dominating write time. Experiment 005's chunk/pool/fsync
findings still apply to (a) uncompressed/intermediate data, (b) many small
files at larger scale, and (c) durable publication (fsync), but the batch
exporter's throughput here is a **codec scheduling** problem.

> **Update (007 v2):** the fixed grid measured AVIF at 4 images in flight with
> 6, 12, 24 and default codec threads. See
> [`2027-01-02-batch-thread-grid.md`](2027-01-02-batch-thread-grid.md):
> 6 threads was 22 % slower (2384 ms), 12 and 24 threads were within 1.3 %
> (1974 vs 1948 ms), and default was the same as 24 within noise.
> Earlier grid tables were withdrawn because the thread count was set too late
> and the warm-up did not match the measured rows.

## 5. Caveats and next

- Warm cache, one CPU, one disk, 24 small images. Larger images, cold cache,
  network targets or thousands of files can shift the bottleneck back to IO.
- Only two codecs (JPEG/AVIF) and pool sizes 2/4/8 were tested; the joint
  `imageConcurrency × codecThreads` grid is the clear next experiment
  (007 v2), plus stage overlap with bounded read/decode/encode/write queues.
- Worker RSS measurement is process-wide and includes all workers.
- A native C++ batch exporter (experiments 003/004) with explicit thread
  pools is needed to test whether these Node-level conclusions survive
  without the libuv/sharp layer.
