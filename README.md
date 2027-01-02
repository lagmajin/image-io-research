# image-io-research

> Research & experiments on **image file IO through compressed export** —
> discovery → read → decode → pixel processing → encode → write → verify.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Status](https://img.shields.io/badge/status-experimental-orange.svg)](#experiment-index)
[![Smoke tests](https://github.com/lagmajin/image-io-research/actions/workflows/smoke.yml/badge.svg)](https://github.com/lagmajin/image-io-research/actions/workflows/smoke.yml)

This repository is a working research log. Its goal is to understand, measure,
and squeeze every millisecond and byte out of image import/export pipelines:

- **IO layer** — directory scanning, open/stat, buffered vs direct IO, memory
  mapping, async IO (`io_uring` / IOCP / libuv), chunk sizes, write-back and
  fsync policy, atomic replace.
- **Codec layer** — JPEG (libjpeg-turbo / mozjpeg), PNG (libpng / oxipng /
  pngquant), WebP, AVIF (libaom / SVT-AV1 / rav1e), JPEG XL and friends:
  speed/quality/size trade-offs, SIMD, threading, streaming row output.
- **Pipeline layer** — overlap read/decode/encode/write, back-pressure,
  worker threads, batching, caching, deduplication and verification.
- **Evidence** — every claim should be backed by a reproducible benchmark with
  recorded environment, parameters, raw JSON and generated summary tables.

It is intentionally language-agnostic. The Node.js lane (experiments 001/002/
005/006/007) gives a fast, scriptable harness with zero-dependency IO probes
and [`sharp`](https://sharp.pixelplumbing.com/)/libvips codecs. The **native
lane (003/004) is written in D — no C++** — using
[`gamut`](https://code.dlang.org/packages/gamut) for codecs and druntime's
Win32 bindings for IOCP/direct IO. Native optimized-codec (libjpeg-turbo/
libavif) and Rust lanes remain future work under the same conventions.

---

## 日本語サマリ

画像ファイルの**読み込みから圧縮書き出しまでの IO とコーデック処理**を徹底的に
研究・実験するリポジトリです。「なんとなく速い」ではなく、計測結果（JSON /
Markdown）と再現可能な実験コードをセットで残します。

- まずは Node.js で、**依存ゼロのファイル IO / 圧縮パイプライン計測**（実験 001）と、
  **sharp/libvips による画像エンコード比較**（実験 002）から始めています。
- 計測の作法は [`docs/benchmark-methodology.md`](docs/benchmark-methodology.md)、
  最適化の地図は [`docs/io-pipeline.md`](docs/io-pipeline.md)、
  コーデック候補は [`docs/encoder-landscape.md`](docs/encoder-landscape.md)、
  全体計画は [`docs/research-plan.md`](docs/research-plan.md) にあります。
- 実験の追加方法は [`experiments/README.md`](experiments/README.md) を参照してください。
- 結果は各実験の `results/` に安定したファイル名でコミットしています。

---

## The pipeline under study

```mermaid
flowchart LR
    A[Directory scan<br/>discover / stat] --> B[Open file<br/>handle / flags]
    B --> C[Read bytes<br/>buffered · mmap · async]
    C --> D[Decode<br/>JPEG/PNG/WebP/AVIF/JXL]
    D --> E[Pixel work<br/>resize · color · SIMD/GPU]
    E --> F[Encode<br/>quality · effort · threads]
    F --> G[Write bytes<br/>chunks · write-back · fsync]
    G --> H[Atomic replace<br/>temp file → rename]
    H --> I[Verify<br/>hash · re-decode]

    C -. overlap / prefetch .-> D
    D -. overlap .-> E
    E -. overlap .-> F
    F -. streaming rows .-> G
```

Each arrow is a place where latency, throughput, CPU, memory or bytes can be
won or lost. See [`docs/io-pipeline.md`](docs/io-pipeline.md) for the full
optimization catalog and OS-specific notes (Windows / Linux).

## Repository layout

```
image-io-research/
├── README.md                     # this file
├── LICENSE                       # MIT
├── CITATION.cff                  # how to cite this research
├── docs/
│   ├── research-plan.md          # phases, research questions, experiment matrix
│   ├── io-pipeline.md            # stage-by-stage optimization map
│   ├── benchmark-methodology.md  # how measurements must be taken
│   └── encoder-landscape.md      # formats, encoders, IO libraries
├── experiments/
│   ├── README.md                 # experiment index + authoring guide
│   ├── 001-node-io-baseline/     # zero-dependency file IO + gzip/brotli/zstd
│   └── 002-sharp-encode/         # decode/encode/write with sharp + libvips
├── data/                         # datasets (git-ignored except policy README)
└── results/                      # cross-experiment result notes (optional)
```

## Quick start

Requirements: **Node.js ≥ 20.19** (developed on Node 24, Windows; CI also runs
on Ubuntu). No Python or native toolchain is needed for experiments 001–002.

```bash
git clone https://github.com/lagmajin/image-io-research.git
cd image-io-research

# Experiment 001 — zero dependencies, runs immediately:
node experiments/001-node-io-baseline/src/bench.mjs

# Fast smoke check (tiny workload, no result files written):
npm run smoke:001

# Experiment 005 — IO parameter sweep, zero dependencies:
node experiments/005-io-sweep/src/bench.mjs

# Experiment 002 — sharp / libvips:
cd experiments/002-sharp-encode && npm install && npm run bench && cd ../..

# Experiment 006 — real Kodak corpus codec + PSNR comparison:
node scripts/fetch-corpus.mjs --update-manifest   # downloads 24 PNGs (git-ignored)
cd experiments/006-corpus-codec && npm install && npm run bench && cd ../..

# Experiment 007 — serial vs pool vs worker batch export (same corpus):
cd experiments/007-batch-pipeline && npm install && npm run bench
```

From the repository root you can also use:

```bash
npm run bench:001
npm run bench:005
npm run fetch:corpus
npm run bench:006      # requires its own npm install first
npm run bench:007      # requires its own npm install first
npm run smoke          # smoke-checks every experiment that supports it
npm run validate       # validates committed result JSON + corpus manifest
```

Benchmarks write machine-readable JSON and a Markdown table into each
experiment's `results/` directory, and print the Markdown table to stdout.
Runtime scratch files go to `data/runtime/` (git-ignored).

## Experiment index

| ID | Experiment | Stack | What it measures | Status |
|----|------------|-------|------------------|--------|
| [001](experiments/001-node-io-baseline/) | [Node IO baseline](experiments/001-node-io-baseline/README.md) | Node `fs`/`zlib`, zero deps | `writeFile` vs streams vs `fd` writes, `copyFile`, read strategies, fsync cost, gzip/brotli/zstd file pipelines, compression ratio | ✅ runnable, first results committed |
| [002](experiments/002-sharp-encode/) | [sharp encode pipeline](experiments/002-sharp-encode/README.md) | Node + sharp/libvips | JPEG / mozjpeg-style / WebP / AVIF / PNG / JXL encode speed & size, encode-vs-write split, direct `toFile` vs buffer-then-write vs stream pipeline, decode speed | ✅ runnable, first results committed |
| [005](experiments/005-io-sweep/) | [IO chunk/concurrency/durability sweep](experiments/005-io-sweep/README.md) | Node `fs`, child process | Chunk-size knee, concurrent batch IO, libuv 4-thread pool vs `UV_THREADPOOL_SIZE=24`, buffered vs per-file/batch fsync | ✅ results committed |
| [006](experiments/006-corpus-codec/) | [Corpus codec sweep + PSNR](experiments/006-corpus-codec/README.md) | Node + sharp/libvips + Kodak corpus | 24 real photos × 13 JPEG/WebP/AVIF/PNG settings: bytes, bpp, encode/decode ms, RGB PSNR; JSON+CSV+MD | ✅ results committed |
| [003](experiments/003-native-codec/) | [Native D codec shootout](experiments/003-native-codec/README.md) | **D** + gamut (no C++) | Kodak × JPEG quality sweep / PNG / QOI: bytes, time, PSNR; cross-runtime comparison with 006 | ✅ results committed |
| [004](experiments/004-native-io/) | [Native D / Win32 IO](experiments/004-native-io/README.md) | **D** + Win32 IOCP | Chunk sweep, `FILE_FLAG_NO_BUFFERING` direct IO, fsync policy, IOCP overlapped queue window | ✅ results committed (Windows) |
| [007](experiments/007-batch-pipeline/) | [Batch export pipeline](experiments/007-batch-pipeline/README.md) | Node `worker_threads` + sharp + Kodak | Serial codec-threading vs main-thread pool vs worker pool: images/s, per-image p95, RSS for JPEG & AVIF | ✅ results committed |
| 008 | Many-small-files / tile workload | Node + native scanner | Directory scan, stat/open overhead, batching | 📋 planned |
| 009 | Atomic export sets & fsync policy | Node + native | Temp file + rename, manifests, crash consistency | 📋 planned |
| 010 | Content cache & dedup | Node (+ optional SQLite) | Content-addressed cache, repeated exports | 📋 planned |
| 011 | Rust image stack comparison | Rust `image`, `turbojpeg`, `rav1e`, `oxipng` | Cross-language comparison | 💡 idea |
| 012 | GPU / asset-streaming IO | native, GPU | DirectStorage-style pipelines | 💡 idea |

The full matrix and acceptance criteria live in
[`docs/research-plan.md`](docs/research-plan.md).

## Ground rules for results

1. **No benchmark without a machine-readable result file** — parameters,
   environment, timestamps and per-run samples.
2. **Warm vs cold cache is stated explicitly.** Most scripted runs are
   warm-page-cache measurements; cold/durable numbers need extra care and are
   labeled as such.
3. **Compare at matched quality, not matched quality-factor.** A JPEG q80 and
   WebP q80 are not the same quality.
4. **One change at a time** when attributing a speed-up.
5. **Synthetic data is labeled synthetic.** Real photo/corpus measurements
   come with dataset provenance and licenses.

See [`docs/benchmark-methodology.md`](docs/benchmark-methodology.md).

## Initial findings (first baseline)

First warm-cache, synthetic-data measurements on an i7-13700KF / NVMe /
Windows 11 machine (2027-01-01). Full write-up:
[`docs/findings/2027-01-01-first-baseline.md`](docs/findings/2027-01-01-first-baseline.md).

- Buffered single-file IO is already ~2.2–2.6 GB/s; **fsync costs ~5.7×**
  per 32 MiB file, so durability policy is a first-order export decision.
- For generic byte compression, **zstd level 1 matches gzip-9 ratio at
  ~17× throughput**; brotli quality 11 was ~31 s for 32 MiB with no ratio
  gain over quality 5 — not a sane export default.
- For 3.7 MP images, **encoding (~26–360 ms) dwarfs the file write
  (~0.5–4 ms)** on NVMe; codec choice and tuning dominate single-image
  export. AVIF q50 was ~9× smaller than JPEG q80 on the smooth synthetic
  image (do not generalize to photos yet).
- Streaming decode→encode→write can beat serial paths, and sharp produced
  byte-identical `to-file` vs stream outputs.

These are deliberately labeled synthetic/warm-cache numbers; real-corpus,
cold-cache and batch measurements are on the roadmap.

### Second round: IO sweep + real Kodak corpus

- **Chunk size has a real knee**: 4 KiB fd writes reached ~109 MiB/s while
  1–4 MiB chunks reached ~2.45 GB/s; gains flatten past ~256 KiB–1 MiB.
- **Concurrency / libuv pool**: batch IO scales to ~8 concurrent operations;
  raising the default 4-thread pool via `UV_THREADPOOL_SIZE=24` lifted the
  warm-cache write peak from ~5.2 to ~6.6 GB/s in the child-process
  comparison. Per-file fsync (~205 ms for 32 files) barely improved when
  batched (~198 ms) — each handle still flushes.
- **Real photos (Kodak, 24 images) at ~35 dB PSNR**: median JPEG q75 is
  58.4 KiB (34.7 dB, 4.4 ms), WebP q75 42.0 KiB (35.1 dB, 34 ms), AVIF q55
  32.6 KiB (35.1 dB, 185 ms); mozjpeg-style q75 is 46.1 KiB but ~8× slower
  than stock JPEG. Full numbers and CSVs in
  [experiment 006](experiments/006-corpus-codec/), write-up in
  [`docs/findings/2027-01-02-io-sweep-and-corpus.md`](docs/findings/2027-01-02-io-sweep-and-corpus.md).

### Third round: batch export architecture

- **JPEG (fast codec)**: a 4-way image-level async pool reached **~254
  images/s vs ~73 serial** (~3.5×) on the 24-image Kodak batch; 8-way gave
  almost nothing and worsened tail latency. A worker pool matched it but
  raised RSS from ~62 to ~105–145 MiB — workers did **not** help a native
  sharp pipeline.
- **AVIF (slow codec)**: letting libvips/aom use all cores on one image at a
  time was **fastest (5.1 img/s)**; pinning codecs to 1 thread and running an
  image pool plateaued at ~3 img/s. Parallelism is a joint
  `images × codec-threads` choice, not two independent knobs.
- Full tables in [experiment 007](experiments/007-batch-pipeline/) and
  [`docs/findings/2027-01-02-batch-pipeline.md`](docs/findings/2027-01-02-batch-pipeline.md).

### Fourth round: native D codec (003) and Win32/IOCP IO (004), no C++

- **D codec vs sharp**: on the same Kodak photos, the pure-D/stb JPEG produced
  near-identical size/PSNR (q75: 62.8 KiB / 34.6 dB vs 58.4 KiB / 34.7 dB) but
  took ~3× longer to encode and ~6.5× longer to decode; gamut PNG was smaller
  than sharp's default PNG but ~6× slower to encode.
- **Native IO**: buffered writes plateau ~2.3 GB/s and reads ~4.2 GB/s past
  64–256 KiB; synchronous **direct** IO is latency-bound (4 KiB: 65 MiB/s write
  / 32–38 MiB/s read; 1 MiB blocks ~430 MiB/s). Buffered IOCP batches are flat
  across queue windows on warm cache; **direct IOCP** reads gain ~15 % at queue
  depth 4 then saturate (~534 MiB/s), while writes are device-bound at QD1.
- Details: [003](experiments/003-native-codec/) · [004](experiments/004-native-io/)
  · [`docs/findings/2027-01-02-native-d-codec-io.md`](docs/findings/2027-01-02-native-d-codec-io.md).

### Fifth round: pinned codec threads at 4 images in flight (AVIF, 007 v2)

- **Do not pin AVIF codec threads low.** At 4 images in flight, 6 threads per
  image took 2384 ms (22 % slower than 24 threads at 1948 ms).
- **12 and 24 threads are within 1.3 %** (1974 vs 1948 ms). The library
  default (24) is the simplest setting and is within noise of the best value.
- See [`docs/findings/2027-01-02-batch-thread-grid.md`](docs/findings/2027-01-02-batch-thread-grid.md).

### Eighth round: stage overlap with encode=4 (AVIF and JPEG, 007 v2)

- A 4-stage pipeline (read → decode → encode → write, bounded queue of 4)
  with **4 encode workers** on Kodak:
  - AVIF q55 e4: 1707 vs 1746 ms for the current 4-images-in-flight setup.
    This is **within noise**; per-image p95 820 vs 396 ms, RSS 238 vs 139 MiB.
  - JPEG q75: **138 vs 86 ms, 62 % slower**. Decode is the slow JPEG stage
    (5.5 ms per image), and the pipeline has only one decode worker.
- With `encode=1` (one encoder) AVIF was 58 % slower (2652 vs 1676 ms). The
  loss came from the single encode worker, not from the stages.
- Rule: keep the current 4-images-in-flight setup for AVIF and JPEG. See
  [`docs/findings/2027-01-02-stage-overlap.md`](docs/findings/2027-01-02-stage-overlap.md).

## Contributing

Ideas, corrections, new experiments and result data from other machines are
very welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[experiment authoring guide](experiments/README.md#adding-a-new-experiment).
This repository follows [Conventional Commits](https://www.conventionalcommits.org/).

## License

[MIT](LICENSE) © lagmajin. Benchmark result data and documentation are
provided under the same terms unless a dataset or third-party asset states
otherwise.
