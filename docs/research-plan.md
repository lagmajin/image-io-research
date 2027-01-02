# Research plan

Last updated: 2027-01-02

## 1. Mission

Build a body of **reproducible, evidence-backed knowledge** about the image
IO/export pipeline, and turn it into:

1. A catalog of optimization techniques with measured impact.
2. A set of reference implementations (experiments) showing each technique.
3. Reusable benchmark harnesses and result data.
4. Eventually, concrete recommendations for embedding fast image IO into
   native and web/Node applications.

The unit of research is the **image file journey**:

```
directory entry → bytes on disk → decoded pixels → transformed pixels
                → encoded bytes → bytes on disk → verified artifact
```

"Image files and similar" includes sidecar/metadata, thumbnails, proxies,
frame sequences and archives — anything that shares the same read → transform
→ compress → write shape.

## 2. Research questions

### IO layer

- RQ-IO-1: For large sequential image writes on NVMe/SATA SSDs, how do
  `writeFile`, chunked streams, raw `fd.write` loops and memory-mapped
  writes compare in throughput, latency tail and RSS?
- RQ-IO-2: What chunk size and queue depth maximize throughput for each
  strategy? Where do back-pressure and syscall overhead dominate?
- RQ-IO-3: What does durability cost? Compare buffered write, `fsync` per
  file, `fsync` per batch, and temp-file + atomic rename.
- RQ-IO-4: How much do page-cache state and antivirus real-time scanning
  change results on Windows? How should benchmarks report this?
- RQ-IO-5: What can `io_uring` (Linux) and IOCP / registered IO (Windows)
  unlock versus libuv's thread-pool model?
- RQ-IO-6: For many small files (thumbnails, tiles), where does directory
  enumeration + stat + open dominate, and what batching/handle strategies help?
- RQ-IO-7: When do compression and IO overlap profitably, and when does
  compression become the bottleneck that leaves the disk idle?

### Codec layer

- RQ-CODEC-1: At matched visual quality, what is the encode-time / size
  Pareto frontier for JPEG (libjpeg-turbo vs mozjpeg-style), WebP, AVIF,
  PNG/oxipng and JPEG XL on representative photographic and graphic content?
- RQ-CODEC-2: How much do SIMD, thread count, effort/speed presets and
  streaming row encoding change wall time and CPU?
- RQ-CODEC-3: What is the cost of decode → resize-on-the-fly → re-encode
  versus decode full → resize → encode? Which libraries support shrink-on-load?
- RQ-CODEC-4: How do in-memory encode + write compare with direct-to-file and
  streaming pipelines in total time, peak RSS and tail latency?
- RQ-CODEC-5: What are the realistic costs of lossless optimization
  (oxipng, pngquant, zopfli) for export pipelines?

### Pipeline / system layer

- RQ-PIPE-1: How should read, decode, encode and write be overlapped across
  threads/processes for a batch of N images? What is the optimal worker count
  per codec?
- RQ-PIPE-2: What does end-to-end batch throughput look like (images/s,
  MB/s out, CPU%, RSS) versus single-image latency?
- RQ-PIPE-3: How do caching decoded/encoded artifacts, content hashing and
  deduplication change repeated export workloads?
- RQ-PIPE-4: How do results differ across Windows (NTFS/Defender), Linux
  (ext4/io_uring) and macOS?

## 3. Phases

### Phase 0 — Harness and methodology (current)

- Repository structure, result schema, methodology document.
- Experiment 001: dependency-free IO/compression baseline.
- Experiment 002: sharp/libvips codec baseline.
- CI smoke tests so every experiment at least runs.

**Exit criteria:** anyone can clone, run two commands, and reproduce a result
file with environment metadata.

### Phase 1 — Map the IO baseline

- Chunk-size sweeps, queue depth, fsync policy, warm/cold cache.
- Many-small-files vs few-large-files workloads.
- Windows-specific effects (Defender, NTFS, overlapped IO) documented and,
  where possible, measured.
- First native experiment: C++ `CreateFileW`/`ReadFile`/`WriteFile` and
  Linux `io_uring` reference implementations compared with Node.

### Phase 2 — Codec Pareto frontier

- Fixed corpus (synthetic + freely licensed real images) with provenance.
- Matched-quality methodology (SSIM/PSNR, optionally Butteraugli).
- JPEG/WebP/AVIF/PNG/JXL encode matrices; decode matrices.
- Native codec experiments (003) to remove binding overhead and access
  encoder-specific tuning.

### Phase 3 — Overlap and concurrency

- Worker-thread and process pools; pipeline stages with bounded queues.
- Overlap compression with IO; prefetch next file while encoding current.
- Batch scheduler with codec-aware parallelism.
- Measure CPU utilization, disk busy %, queue depths and tail latency.

### Phase 4 — Batch, cache and watch workloads

- Directory scan strategies, incremental export, file watching.
- Content-addressed cache, dedup, atomic publication of export sets.
- Crash consistency: temp files, manifests, fsync ordering.

### Phase 5 — Synthesis

- Decision guide: "for workload X on OS Y, use strategy Z".
- Reference implementation of a fast batch image exporter.
- Upstream issues/PRs where harnesses expose real problems.

## 4. Experiment matrix

IDs are permanent. An ID is never reused; abandoned experiments keep their
number with a status note.

| ID | Title | Layer | Stack | Status |
|----|-------|-------|-------|--------|
| 001 | Node IO + compression baseline | IO | Node `fs`/`zlib` | ✅ done v1 |
| 002 | sharp encode/decode/write baseline | Codec/IO | Node + sharp | ✅ done v1 |
| 003 | Native codec shootout (D lane) | Codec | **D** + gamut/stb-D-port (no C++) | ✅ done v1 (JPEG q-sweep/PNG/QOI + PSNR; turbo/avif bindings pending) |
| 004 | Native IO: overlapped / direct / IOCP (D lane) | IO | **D** + Win32 IOCP/overlapped/NO_BUFFERING | ✅ done v2 (chunk/direct/fsync/buffered+direct IOCP QD; small-block high-QD → 008; io_uring/mmap pending) |
| 005 | Chunk size, concurrency & durability sweep | IO | Node `fs` + UV-pool child | ✅ done v1 (chunk knee, pool ceiling, fsync policy) |
| 006 | Real-corpus codec sweep + PSNR | Codec | sharp + Kodak + PSNR | ✅ done v1 (13 settings × 24 images; SSIM/effort sweep pending) |
| 007 | Batch pipeline with worker pools | Pipeline | Node worker_threads + sharp | ✅ done v2 (v1 architectures + AVIF pinned codec-thread sweep at 4 images + stage overlap: encode=1 was 58 % slower, encode=4 within noise for AVIF and 62 % slower for JPEG) |
| 008 | Many-small-files / tile workload | IO | Node + C++ scanner | 📋 planned |
| 009 | Atomic export sets and fsync policy | IO/Pipeline | Node + native | 📋 planned |
| 010 | Content cache and dedup | Pipeline | Node + SQLite? | 📋 planned |
| 011 | Rust image stack comparison | Codec/IO | Rust `image`, `turbojpeg`, `rav1e`… | 💡 idea |
| 012 | GPU/DirectStorage-style asset streaming | IO/Pipeline | native, GPU | 💡 idea |

Status legend: 💡 idea · 📋 planned · 🚧 in progress · ✅ done (versioned) ·
⚰️ abandoned (reason recorded).

## 5. Cross-cutting conventions

- **One experiment, one question family.** Experiments may share a dataset
  and a result schema, but each has its own directory and README.
- **Results are append-honest.** If a change makes numbers worse, keep the
  result and say so. Do not rewrite history to make a technique look good.
- **Versions matter.** Record runtime, library and OS versions in every
  result file.
- **No secrets, no private images.** Datasets must be redistributable or
  generated; private corpora are measured locally but never committed.
- **Small and fast first.** Every experiment must have a `--smoke` mode that
  finishes in seconds and is used by CI.
