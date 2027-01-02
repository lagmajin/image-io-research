# Second-round findings — IO parameter sweep and the real-corpus codec frontier

Date: 2027-01-02
Machine: Windows 11 (10.0.26300), i7-13700KF (16C/24T), 32 GiB RAM, NVMe (V:)
Runtime: Node v24.14.0; sharp 0.35.6 / libvips 8.18.8
Data: warm page cache; IO groups use synthetic buffers, codec group uses the
24-image Kodak Lossless True Color corpus (SHA-256 verified).

Result files:

- [`../../experiments/005-io-sweep/results/005-io-sweep-win32-x64.md`](../../experiments/005-io-sweep/results/005-io-sweep-win32-x64.md)
- [`../../experiments/006-corpus-codec/results/006-corpus-codec-win32-x64.md`](../../experiments/006-corpus-codec/results/006-corpus-codec-win32-x64.md)
- [`../../experiments/006-corpus-codec/results/006-corpus-codec-win32-x64.csv`](../../experiments/006-corpus-codec/results/006-corpus-codec-win32-x64.csv)

## 1. Chunk size: the knee is between 64 KiB and 1 MiB

One 64 MiB file, median of 5 runs (selected rows):

| Chunk | write-stream | write-fd loop | read-stream |
|---:|---:|---:|---:|
| 4 KiB | 200 MiB/s (319.6 ms) | **109 MiB/s (585.9 ms)** | 123 MiB/s (521.1 ms) |
| 16 KiB | 426 | 392 | 390 |
| 64 KiB | 1130 | 1029 | 787 |
| 256 KiB | 1872 | 1800 | 1324 |
| 1 MiB | 2345 | 2287 | 1880 |
| 4 MiB | **2484** | **2454** | **1989** |

- Naive 4 KiB `FileHandle.write` loops are the worst case: ~109 MiB/s,
  ~22× slower than 1–4 MiB chunks, because every chunk is an awaited syscall
  round-trip.
- Gains largely flatten after **256 KiB–1 MiB**; there is little reason to
  use multi-MiB chunks for a streaming exporter when memory matters.
- Reads scale similarly but stay below writes here; stream `highWaterMark`
  matters just as much as the write chunk.

## 2. Concurrency: batch IO scales to ~8 in-flight operations; the libuv pool is a real ceiling

Batch of 64 × 1 MiB files, aggregate MiB/s, medians:

| Concurrency | write (pool 4) | read (pool 4) | write (UV=24) | read (UV=24) |
|---:|---:|---:|---:|---:|
| 1 | 1576 | 1191 | 1481 | 1044 |
| 2 | 1236* | 2260 | 2748 | 1962 |
| 4 | 4452 | 3905 | 3573* | 3711 |
| 8 | **5163** | **4692** | 6563 | 5340 |
| 16 | 4944 | 4355 | 6454 | 5427 |
| 24 | 4382 | 4440 | **6589** | **5788** |

\* Some low-concurrency rows showed high variance / outliers (e.g. c2 write
median 51.8 ms but min 20.6 ms; UV24 c4 write mean 63 ms vs median 18 ms),
likely scheduler/AV/page-cache noise. Treat the plateau, not individual
noisy points, as the finding.

- Under Node's default **4-thread** libuv pool, batch throughput rises
  sharply to about 8 concurrent operations and then plateaus / slightly
  declines (extra contention).
- Re-running the same sweep in a child process with
  `UV_THREADPOOL_SIZE=24` raised the warm-cache peak to ~6.6 GB/s write and
  ~5.8 GB/s read — roughly **+27 % / +23 %** over the default-pool c8 peaks.
  The pool ceiling is therefore measurable even though the workload is
  page-cache bound.
- Single operations (c1/c2) were not faster in the UV24 child and were
  sometimes slower (new process, fresh buffer first-touch). The pool tune is
  a **batch** lever, not a single-file latency lever.
- This is still warm-cache; device-bound queues and IOCP/io_uring remain
  experiment 004.

## 3. Durability: fsync is ~5.5×; batching sync calls barely helps

32 files × 2 MiB (64 MiB total):

| Policy | Median | Throughput |
|---|---:|---:|
| buffered `writeFile` | 37.0 ms | 1729 MiB/s |
| fsync per file | 204.8 ms | 312 MiB/s |
| write all, then fsync all | 198.4 ms | 323 MiB/s |

- Per-file durability costs ~5.5× the buffered batch.
- "Batch fsync" (write everything first, flush each handle afterwards) was
  only ~3 % faster: on Windows each `FlushFileBuffers` is still an
  independent flush, so **32 flushes dominate**. To amortize durability you
  need fewer flush boundaries — one archive/container, a journal, or a
  manifest committed once (experiment 009) — not just reordered calls.

## 4. Real photographs: the size/time/quality frontier (Kodak, n=24)

Median per-image values across 24 photos; PSNR vs the lossless PNG:

| Setting | Median size | Total (24) | bpp | Encode ms | Decode ms | PSNR |
|---|---:|---:|---:|---:|---:|---:|
| JPEG q60 4:2:0 | 43.3 KiB | 1.13 MiB | 0.901 | 4.1 | 3.6 | 33.3 dB |
| JPEG q75 4:2:0 | 58.4 KiB | 1.51 MiB | 1.217 | 4.4 | 3.7 | 34.7 dB |
| JPEG q85 4:2:0 | 81.3 KiB | 2.06 MiB | 1.694 | 4.6 | 3.8 | 36.5 dB |
| JPEG q95 4:2:0 | 151.8 KiB | 3.72 MiB | 3.162 | 5.2 | 4.3 | 40.8 dB |
| JPEG q75 + moz presets | 46.1 KiB | 1.20 MiB | 0.961 | 33.8 | 4.7 | 34.3 dB |
| WebP q60 | 33.9 KiB | 0.93 MiB | 0.705 | 32.3 | 10.0 | 34.0 dB |
| WebP q75 | 42.0 KiB | 1.12 MiB | 0.875 | 34.5 | 10.4 | 35.1 dB |
| WebP q85 | 65.9 KiB | 1.71 MiB | 1.374 | 38.8 | 12.0 | 37.8 dB |
| WebP q95 | 135.8 KiB | 3.29 MiB | 2.830 | 48.7 | 14.5 | 42.1 dB |
| AVIF q40 e4 | 15.9 KiB | 0.45 MiB | 0.332 | 145.9 | 20.6 | 31.9 dB |
| AVIF q55 e4 | 32.6 KiB | 0.85 MiB | 0.679 | 185.5 | 21.8 | 35.1 dB |
| AVIF q70 e4 | 58.4 KiB | 1.40 MiB | 1.216 | 223.2 | 26.3 | 38.4 dB |
| PNG l6 (lossless) | 736.8 KiB | 17.72 MiB | 15.35 | 23.7 | 6.0 | ∞ |

Reading at roughly matched PSNR:

- **~35 dB**: AVIF q55 (32.6 KiB) is **44 % smaller** than stock JPEG q75
  (58.4 KiB) and WebP q75 (42.0 KiB) is **28 % smaller** — but encode time
  rises ~42× (AVIF) and ~8× (WebP) versus JPEG's ~4 ms.
- **~38 dB**: AVIF q70 (58.4 KiB, 38.4 dB) is **28 % smaller and +1.9 dB**
  vs JPEG q85 (81.3 KiB, 36.5 dB); WebP q85 sits between.
- **mozjpeg-style q75** produced ~21 % smaller files than stock q75
  (46.1 vs 58.4 KiB) at slightly lower measured PSNR and ~8× encode time —
  a useful offline/archive preset, a questionable interactive default.
- **Decode cost matters for distribution**: AVIF decode was ~6× JPEG
  (≈22–26 ms vs ≈4 ms) and WebP ~3× (≈10–14 ms) at this resolution.
- **Lossless PNG level 6 is not fully optimized**: the corpus total was
  17.72 MiB vs the curated originals' 14.68 MiB (~21 % larger). Recompressing
  with stronger PNG filters/oxipng should recover space without quality
  loss (future native experiment 003).

## 5. Engineering notes

- The canonical Kodak path is `https://r0k.us/graphics/kodak/kodak/kodimNN.png`
  (the initial 404 came from the wrong `kodakNN.png` name). The fetcher
  verifies PNG magic/IHDR, SHA-256 against a committed manifest, and has a
  GitHub mirror fallback.
- The result validator now accepts both the `scenarios[]` schema (001/002/005)
  and the `aggregate[] + rows[]` corpus schema (006), validates the corpus
  manifest, and skips `node_modules`.
- All new experiments have `--smoke` modes; CI runs them on Ubuntu and
  Windows without downloading the corpus (006 smoke uses synthetic images).

## 6. Recommended next step

The data now supports a **batch exporter** experiment (007): bounded queues
between read → decode → encode → write, worker threads for codecs, and
`UV_THREADPOOL_SIZE` tuned for the IO stage, measured in images/s and RSS
across the Kodak corpus. After that, the native C++ lane (Visual Studio
Community 2026 + CMake are already present) can target chunk/direct-IO and
oxipng/libavif tuning with the same JSON schema.
