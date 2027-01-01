# First baseline findings — IO compression & sharp encode

Date: 2027-01-01
Machine: Windows 11 (10.0.26300), i7-13700KF (16C/24T), 32 GiB RAM, NVMe SSD (V:)
Runtime: Node v24.14.0; sharp 0.35.6 / libvips 8.18.8
Data: deterministic **synthetic** patterns/images, warm page cache, local disk.

Source data:

- [`../../experiments/001-node-io-baseline/results/001-node-io-baseline-win32-x64.md`](../../experiments/001-node-io-baseline/results/001-node-io-baseline-win32-x64.md)
- [`../../experiments/002-sharp-encode/results/002-sharp-encode-win32-x64.md`](../../experiments/002-sharp-encode/results/002-sharp-encode-win32-x64.md)

These are **plumbing baselines**, not image-quality conclusions. The
synthetic content is smoother and more compressible than real photos, and
all IO numbers are warm-cache.

## 1. File IO is already fast; durability is the expensive part

For a 32 MiB file on this NVMe, median of 5 runs:

| Operation | Median | Effective throughput |
|---|---:|---:|
| `fs.copyFile` | 7.74 ms | 4135 MiB/s |
| chunked write stream | 12.29 ms | 2605 MiB/s |
| `FileHandle.write` loop | 12.33 ms | 2595 MiB/s |
| `fs.writeFile` | 14.57 ms | 2196 MiB/s |
| `readFile` / read stream | ~13.9 ms | ~2310 MiB/s |
| read + SHA-256 | 28.85 ms | 1109 MiB/s |
| write + **fsync** | 82.52 ms | 388 MiB/s |

Takeaways:

- On warm cache, the Node IO strategies differ by only a few milliseconds
  for a single large file; the OS page cache absorbs the writes.
- **Forcing durability (`fsync`) costs ~5.7× the buffered write time** for
  this file. Per-file fsync policy is therefore a first-order design
  decision for export tools; batching syncs and using temp-file + atomic
  rename is the likely sweet spot (experiment 009).
- `copyFile` beats any read/write loop because the copy stays in the kernel.
- Hashing while reading roughly halves effective throughput, but can be
  overlapped with the read stream instead of done as a separate pass.

## 2. Generic compression: zstd level 1 is the standout; brotli q11 is not

32 MiB `mixed` pattern (60% gradient / 40% deterministic noise blocks),
file→compressor→file pipelines:

| Pipeline | Median | Throughput (input) | Output ratio |
|---|---:|---:|---:|
| zstd level 1 | 38.2 ms | 837 MiB/s | 0.4450 |
| brotli quality 1 | 64.9 ms | 493 MiB/s | 0.4451 |
| zstd level 3 | 58.8 ms | 544 MiB/s | 0.4450 |
| zstd level 9 | 65.6 ms | 488 MiB/s | 0.4430 |
| brotli quality 5 | 214.0 ms | 150 MiB/s | **0.4421** |
| gzip level 6 | 344.6 ms | 93 MiB/s | 0.4498 |
| gzip level 9 | 667.4 ms | 48 MiB/s | 0.4498 |
| brotli quality 11 | **31 385 ms** | 1.0 MiB/s | 0.4449 |

Takeaways:

- **zstd level 1 matches gzip-9's ratio (~0.445 vs 0.450) at ~17× the
  throughput** on this workload. For intermediate/archive data in an export
  pipeline, zstd is the new default to beat.
- Raising gzip from 6 → 9 doubled time for no measurable ratio gain here.
- brotli q5 achieved the best ratio (0.4421) but took ~3.3× longer than
  zstd-9, which was within 0.2% ratio.
- **brotli q11 was pathological for this content**: ~31 s for 32 MiB
  (~480× slower than q1) with *worse* ratio than q5. Maximum brotli effort
  should not be a default in automated export.
- These ratios describe the synthetic blend only. Already-compressed image
  files (JPEG/AVIF/…) will not benefit from generic compression at all.

## 3. Image encoding: codec time dominates file write; format trade-offs are huge

2560×1440 (3.69 MP) synthetic RGB, sharp 0.35.6 / libvips 8.18.8, median of
3 runs. "Buffer" = raw pixels → encoded memory; "write" = buffer → file.

| Format setting | Encode-buffer median | Encode+write total | Write stage | Encoded size |
|---|---:|---:|---:|---:|
| JPEG q80 (fast defaults) | 28.5 ms (129 MPix/s) | 26.6 ms | 0.78 ms | 502.5 KiB |
| JPEG q85 + mozjpeg presets | 377.7 ms (9.8 MPix/s) | 356.9 ms | 0.59 ms | 436.9 KiB |
| WebP q80 | 343.7 ms (10.7 MPix/s) | 338.2 ms | 0.76 ms | 570.5 KiB |
| AVIF q50 effort 4 | 346.2 ms (10.7 MPix/s) | 343.2 ms | 0.51 ms | **55.4 KiB** |
| PNG level 6 | 200.4 ms (18.4 MPix/s) | 207.6 ms | 3.85 ms | 9.33 MiB |

End-to-end file paths (decode source JPEG + encode + write):

| Path | Median | Output |
|---|---:|---:|
| `to-file` JPEG q80 | 44.3 ms | 449.2 KiB |
| `stream` JPEG q80 | 33.4 ms | 449.2 KiB |
| `to-file` WebP q80 | 381.1 ms | 627.4 KiB |
| `stream` WebP q80 | 357.7 ms | 627.4 KiB |
| `to-file` AVIF q50 e4 | 452.0 ms | 57.4 KiB |
| `to-file` PNG l6 | 221.4 ms | 9.23 MiB |
| decode JPEG → raw | 32.9 ms (112 MPix/s) | 10.55 MiB raw |

Takeaways:

- **Writing the encoded file is negligible (~0.5–4 ms) next to encoding
  (~26–356 ms) at this resolution on NVMe.** For single large images the
  optimization target is the codec, not `write()`. IO strategy matters much
  more for many small files, uncompressed intermediates, or very fast codecs
  (JPEG q80 where decode+encode is only tens of ms).
- **The mozjpeg optimization preset costs ~13× encode time** versus fast
  JPEG defaults in this build. (The two scenarios also differ in quality
  setting, q80 vs q85, so the size delta cannot be attributed to the preset
  alone — matched-quality testing is experiment 006.)
- **AVIF was ~9× smaller than JPEG q80 on this smooth synthetic image** at
  similar encode time to WebP — but synthetic gradients are unusually
  AVIF-friendly; do not expect this ratio on noisy photos.
- On this particular synthetic content, WebP q80 came out *larger* than
  JPEG q80 (570 vs 502 KiB). Again, quality factors are not matched and the
  content is not photographic; this is a measurement of the harness, not a
  format verdict.
- **Streaming can beat serial decode-then-encode**: the JPEG stream pipeline
  (33.4 ms, including decode) was faster than the raw-buffer encode path
  (28.5 ms encode only is not directly comparable, but the overlap of load,
  processing and save in libvips strips is visible against `to-file` at
  44.3 ms). `to-file` and `stream` produced byte-identical outputs,
  confirming deterministic encoding.

## 4. Harness notes (Windows)

- Scenario IDs contain `:` (e.g. `to-file:jpeg-q80`). Using them directly in
  file names on NTFS creates **Alternate Data Streams** (`file:stream`),
  leaving zero-byte base files and hiding output data. The harness now
  slugifies IDs for temp file names; result JSON keeps the canonical IDs.
- PowerShell merges of stderr (`2>&1`) can surface native progress logs as
  `NativeCommandError` noise even when the process exits 0. Benchmark
  progress is logged on stderr by design; check `$LASTEXITCODE`, not the
  redirection noise.

## 5. What this does not prove yet

- Nothing about real photos, screenshots, graphics or alpha channels.
- Nothing about cold-cache / device-bound IO, io_uring/IOCP, or queue depth.
- Nothing about batch throughput or worker-pool scaling.
- Nothing about matched visual quality (SSIM/PSNR/Butteraugli).
- Results are from one machine; other CPUs, libvips builds and disks will
  differ. Add result files from your machine via PR.

## 6. Suggested next actions

1. Run 001 with `--pattern gradient` and `--pattern noise` to bracket
   compression behavior; add a chunk-size sweep (experiment 005).
2. Add a small **real image corpus** with a committed manifest (URL,
   license, SHA-256) and re-run 002.
3. Add quality metrics and matched-quality settings (experiment 006).
4. Prototype the batch pipeline with `worker_threads` and bounded queues
   (experiment 007), measuring images/s and RSS.
5. Start the native C++ IO/codec lane (experiments 003/004) with the same
   JSON schema.
