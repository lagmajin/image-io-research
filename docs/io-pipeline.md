# The image IO → compressed-export pipeline: optimization map

This document is the catalog of where time and bytes go. It is intentionally
broad; individual claims are validated (or not) by experiments linked from
each section.

```
┌─────────────┐  ┌──────────┐  ┌────────┐  ┌───────────┐  ┌────────┐  ┌──────────┐  ┌────────┐
│ 1. discover │→ │ 2. open  │→ │ 3. read│→ │ 4. decode │→ │5. pixel│→ │ 6. encode│→ │ 7. write│
│ scan/stat   │  │ handles  │  │ bytes  │  │  to pixels│  │  work  │  │ compress │  │ + fsync │
└─────────────┘  └──────────┘  └────────┘  └───────────┘  └────────┘  └──────────┘  └────┬───┘
                                                                                         ↓
                                                                                  ┌────────────┐
                                                                                  │8. publish  │
                                                                                  │tmp→rename  │
                                                                                  │+ verify    │
                                                                                  └────────────┘
```

For a single image the stages are serial. For batches, stages of different
images can overlap (see §9).

---

## 1. Discovery: directory scan and metadata

Costs appear when exporting or importing whole folders, watches, or tile sets.

- **Batch directory enumeration.** Prefer `FindFirstFileExW` /
  `GetFileAttributesExW` (Windows) or `getdents64` + `fstatat` (Linux) over
  one `stat` per path; Node's `fs.readdir({ withFileTypes: true })` already
  avoids extra stat calls for type info.
- **Avoid redundant stats.** Cache size/mtime; use them for change detection
  instead of re-hashing.
- **Know the filesystem.** NTFS directory indexes, ReFS, network shares and
  WSL2 `/mnt` paths have very different enumeration costs.
- **Filter early.** Extension/magic-byte filtering before opening files.
  Magic bytes are more reliable than extensions.
- **Ordering.** Sequential access in directory order is friendlier to
  prefetch than random order; sort only when needed.
- **Watch vs rescan.** `ReadDirectoryChangesW` / inotify / FSEvents avoid
  full rescans but require reconciliation after overflow and startup.

Experiments: 008 (planned).

## 2. Open: handles and flags

- **Open once, reuse.** For multi-pass processing (probe → decode →
  thumbnail), keep the handle or the decoded buffer instead of reopening.
- **Access hints.**
  - Windows: `FILE_FLAG_SEQUENTIAL_SCAN` helps the cache manager prefetch;
    `FILE_FLAG_RANDOM_ACCESS` disables aggressive prefetch for random patterns;
    `FILE_FLAG_OVERLAPPED` for async IO; `FILE_FLAG_NO_BUFFERING` for
    direct IO (alignment requirements!).
  - Linux: `posix_fadvise(POSIX_FADV_SEQUENTIAL|WILLNEED)`, `O_DIRECT`,
    `O_NOATIME` (with care), `io_uring`.
- **Share modes and antivirus.** On Windows, default share modes and
  Defender real-time scanning can serialize opens of newly written files.
  Measure with and without an exclusion for the *test directory only*; never
  ask users to disable AV globally.
- **Path normalization.** Long paths (`\\?\`), Unicode normalization and
  relative-path resolution cost CPU at scale.

## 3. Read: getting bytes into user space

| Strategy | Mechanism | Best at | Caveats |
|---|---|---|---|
| `readFile` / `ReadFile` | buffered, one-shot | small files, simplicity | copies through page cache; whole buffer resident |
| Chunked stream | buffered, bounded memory | large files, pipeline overlap | chunk size and back-pressure matter |
| `mmap` / `MapViewOfFile` | map page cache into address space | random access, zero-copy-ish | page faults, mapping setup cost, 32-bit limits |
| Direct IO (`O_DIRECT` / `NO_BUFFERING`) | DMA to user buffers | very large sequential IO, bypass cache | sector alignment, can be slower for cached/re-read data |
| Async (`io_uring`, IOCP, overlapped) | many in-flight operations | queue depth, parallel files | complexity; Node hides this behind libuv pool |
| `sendfile` / copy offload | kernel→kernel | pure copies | no decode/transform in the middle |

Levers:

- **Chunk size sweep** (e.g. 64 KiB – 8 MiB): too small → syscall/loop
  overhead; too big → memory and latency. Experiment 005.
- **Queue depth / concurrency**: one file per in-flight request vs many
  concurrent files; SSDs need queue depth to saturate.
- **Prefetch next file** while processing the current one.
- **Avoid double buffering**: don't copy stream chunks into a growing array
  unless the decoder needs contiguous bytes; feed decoders incrementally.
- **Page cache awareness**: warm-cache numbers measure software + memory
  bandwidth; cold-cache numbers measure the device. Report which.

Experiment 001 measures the portable subset from Node.

## 4. Decode: compressed bytes → pixels

- **Choose the decoder deliberately.** `libjpeg-turbo` (SIMD) is dramatically
  faster than plain libjpeg; `mozjpeg` is primarily an *encoder* optimization
  set. PNG decoders: libpng, `spng`, `lodepng`; WebP: libwebp; AVIF:
  libavif + dav1d/aom; JXL: libjxl.
- **Shrink-on-load.** libvips/sharp can decode only the needed resolution
  for thumbnails (`resize` before full decode where supported,
  `fastShrinkOnLoad`). Never decode 60 MP to make a 400 px thumbnail.
- **Pixel format.** Decode directly to the format the next stage wants
  (RGB/RGBA, 8/16-bit, float) to avoid conversion passes.
- **Progressive JPEG** can be slower to decode but enables early display;
  it also affects encode size.
- **Threading.** Some codecs parallelize internally (AV1, JXL); JPEG/PNG
  typically decode serially per image, so batch parallelism across images
  scales better.
- **Corruption handling.** Fail fast on truncated files; avoid partial
  outputs being published.

Experiment 002 measures JPEG/WebP/AVIF/PNG decode via sharp; 003 adds native.

## 5. Pixel processing

- **Zero-copy and in-place** operations where possible; avoid
  `getPixels`/`putPixels` style full-frame copies.
- **SIMD** (SSE2/AVX2/NEON) for resize, color conversion, alpha
  premultiplication; libraries like libvips, OpenCV, skia, DirectXTex already
  do this.
- **Tiling / strip processing** keeps working sets in cache and enables
  streaming encode.
- **GPU paths** (D3D12/Vulkan compute, CUDA, Metal) help for heavy transforms
  and many images; upload/readback over PCIe can erase gains for trivial ops.
- **Color management** (ICC transforms, linear light) is real work — include
  it in timings when used.

## 6. Encode: pixels → compressed bytes

The biggest size/CPU trade-off in the pipeline.

- **Format choice dominates.** Modern codecs (AVIF, JXL, WebP) can beat JPEG
  by 25–50% at matched quality but cost more encode CPU. See
  [encoder-landscape.md](encoder-landscape.md).
- **Quality factor ≠ quality.** Compare at matched SSIM/PSNR/Butteraugli or
  at matched visual inspection; q80 in one codec is not q80 in another.
- **Effort / speed presets.** AVIF effort 0–10, JXL effort 1–9, WebP method
  0–6, PNG compression level and oxipng/zopfli passes. Measure the curve, not
  one point.
- **Encoder-specific wins:**
  - JPEG: optimized Huffman, trellis quantization, progressive scans
    (mozjpeg-style), correct chroma subsampling.
  - PNG: oxipng/zopfli for lossless size; pngquant for lossy palette;
    strip metadata.
  - WebP: method 6, multi-threaded, exact vs lossy alpha.
  - AVIF: tune `effort`, `chromaSubsampling`, bit depth, encoder backend
    (aom vs SVT-AV1 vs rav1e).
  - JXL: effort and distance; lossless modular mode for graphics.
- **Streaming / row-based encoding** avoids holding the whole compressed
  output; many encoders still buffer internally.
- **Metadata policy.** Strip EXIF/XMP by default for export, or preserve
  deliberately; metadata can be a surprising fraction of small files.
- **Determinism.** Same input + settings + encoder version should produce
  identical bytes where possible; this enables caching and dedup.

Experiments 002, 003, 006.

## 7. Write: compressed bytes → disk

- **Write to a temp file in the same directory**, then atomically rename
  (`MoveFileExW(MOVEFILE_REPLACE_EXISTING)` / `rename`). Readers never see a
  half-written export; crashes leave only temp files to clean.
- **Buffered vs durable.** `write()` returns once bytes are in the page
  cache; power loss can lose them. `FlushFileBuffers` / `fsync` /
  `fdatasync` enforce durability and are expensive — measure per-file vs
  batched sync.
- **Chunked writes with back-pressure** keep memory bounded; respect
  `write()` return values and stream `drain` events.
- **Preallocation.** For known-size outputs, `SetEndOfFile`/`fallocate` can
  reduce fragmentation; be careful with temp+rename.
- **Compression at the filesystem level** (NTFS compression, ZFS/btrfs
  compression) interacts with codec compression — usually redundant for
  already-compressed images but relevant for intermediate/raw data.
- **Antivirus / indexers** scan new files; signed binaries and directory
  exclusions (where appropriate) change results.
- **Network/removable targets** need different timeouts, temp placement and
  sync strategy; never assume local NVMe behavior.

Experiment 001 measures write strategies and fsync cost; 009 covers atomic
export sets.

## 8. Verify

- **Hash while writing** (or re-read) to detect corruption; hash cost can be
  overlapped with the write stream.
- **Re-decode the exported file** for critical exports; this also validates
  encoder output and metadata.
- **Manifest files** for export sets: list of relative paths, sizes, hashes,
  encoder versions and settings; write manifest last, atomically.

## 9. Pipeline overlap and concurrency

A serial pipeline leaves resources idle: while the encoder burns CPU, the
disk waits; while the disk writes, the CPU waits.

```
serial:   [read][decode][encode][write] [read][decode][encode][write] ...
pipelined:
file A:   [read][decode][encode][write]
file B:        [read ][decode ][encode ][write]
file C:             [read  ][decode  ][encode ][write]
```

- Use **bounded queues** between stages to cap memory; apply back-pressure.
- **Parallelism differs per stage**: decoding/encoding scale across cores;
  writing to one disk does not scale linearly and can degrade with random
  IO. Measure, don't assume `workers = cores`.
- **Batch vs latency**: optimize total throughput for exports; optimize
  first-image latency for interactive use.
- Node specifics: JS is single-threaded; use `worker_threads` for CPU work,
  streams for back-pressure, and remember libuv already uses a thread pool
  for file IO (default 4 threads; `UV_THREADPOOL_SIZE`).
- Native specifics: io_uring/IOCP for many in-flight IOs; thread pools for
  codecs; GPU for pixel stages.

Experiment 007 (planned).

## 10. What to record for any IO experiment

1. Workload: file count, sizes, content entropy, access pattern.
2. Device: model, bus (NVMe/SATA/USB/network), filesystem, free space.
3. OS and kernel/build; power plan; AV state (and whether exclusions used).
4. Cache state: cold (dropped/standby list cleared) or warm, and how.
5. Strategy and parameters: chunk size, queue depth, flags, sync policy.
6. Metrics: wall time, throughput (MiB/s), IOPS if available, CPU time,
   peak RSS, bytes written/read, syscall counts where possible.
7. Repetition: warm-up, N runs, median/min/p95, variance.

See [benchmark-methodology.md](benchmark-methodology.md) for the exact
procedure and result schema.
