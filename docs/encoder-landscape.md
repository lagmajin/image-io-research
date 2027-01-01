# Encoder and IO library landscape

A living map of candidate technologies. Inclusion is not endorsement;
licenses and patent situations must be checked per use. Last reviewed for
the initial scaffold (2026-01).

## 1. Image formats / codecs

| Format | Typical use | Strengths | Costs / notes | Reference encoders/decoders |
|---|---|---|---|---|
| JPEG | Photos, universal | Fast decode (SIMD), universal support | Block artifacts; no alpha; older entropy coding | libjpeg-turbo, mozjpeg (encoder tuning), libjpeg |
| PNG | Lossless graphics, alpha | Lossless, simple, universal | Large for photos; slow max compression | libpng, spng, oxipng, zopfli, pngquant (lossy) |
| WebP | Web images | Better lossy compression than JPEG; alpha; animation | Encode speed at high method; older decoder gaps mostly gone | libwebp |
| AVIF (AV1) | Modern photos/HDR | Excellent compression, 10/12-bit, alpha | Slow high-effort encode; encoder variance (aom/SVT/rav1e) | libavif, aom, SVT-AV1, rav1e, dav1d (decode) |
| JPEG XL | Modern general format | Lossless + lossy, fast decode, responsive, HDR | Ecosystem adoption; encoder maturity | libjxl |
| HEIC/HEIF | Mobile ecosystems | Good compression, tiles | Patent/licensing and platform support complexity | libheif + x265/libde265 |
| AVIF/HEIC sequence | Burst/animation | Inter-frame compression | Container complexity | — |
| GIF | Animation, legacy | Universal, simple | 256 colors, poor compression | gifsicle |
| BMP/TIFF/OpenEXR | Intermediate/raw/HDR | Lossless, high bit depth, tiles | Huge files; specialized | libtiff, OpenEXR |
| QOI / QOIR | Fast lossless intermediate | Trivial, very fast encode/decode | Modest compression; not a delivery format | qoi |
| Raw camera (CR3/NEF/ARW…) | Source assets | Sensor data | Vendor formats; need RawSpeed/LibRaw | LibRaw, RawSpeed |

### Encoder tuning highlights

- **JPEG**: `optimize_coding`/progressive, trellis quantization,
  overshoot deringing, quantization tables, chroma subsampling (4:2:0 vs
  4:4:4). mozjpeg-style defaults trade encode time for size.
- **PNG**: filter selection, zlib strategy/level, then oxipng (lossless
  recompression) or pngquant (lossy 8-bit palette). Strip ancillary chunks.
- **WebP**: `method` (0–6), quality, alpha quality, segments, partition
  limits, multithreading.
- **AVIF**: `effort`/`speed`, quality, chroma, bit depth, encoder backend,
  tile/thread settings. Encode time grows steeply with effort.
- **JXL**: `effort` (1–9), `distance` (quality), modular vs VarDCT,
  lossless, resampling, brotli metadata.

## 2. IO and imaging libraries

| Library | Language | Role | Notes |
|---|---|---|---|
| Node `node:fs` / `node:stream` | JS | Portable file IO | libuv thread pool for file ops; streams give back-pressure |
| libuv | C | Cross-platform async IO | Thread pool (default 4; `UV_THREADPOOL_SIZE`) for files |
| libvips | C | Streaming image processing | Demand-driven, tiled, low memory, shrink-on-load; sharp is its Node binding |
| sharp | JS/Node | Image encode/decode/resize | Prebuilt binaries, exposes libvips + format support; experiment 002 |
| ImageMagick | C + bindings | Swiss-army imaging | Many delegates; process/thread behavior varies |
| OpenImageIO | C++ | VFX-oriented image IO | Many formats, scanline/tiled APIs, color pipeline |
| stb_image / stb_image_write | C | Single-header load/write | Great for tools; limited format/tuning |
| libjpeg-turbo | C | SIMD JPEG codec | Baseline for fast JPEG |
| mozjpeg | C | JPEG encoder fork | Better compression via encoder optimizations |
| libpng / spng | C | PNG codec | spng is a simpler modern alternative |
| oxipng | Rust/CLI | PNG optimizer | Lossless post-processing |
| pngquant | C/CLI | Lossy PNG compressor | Palette quantization |
| libwebp | C | WebP codec | — |
| libavif + aom/SVT-AV1/rav1e | C/C++/Rust | AVIF codec | Backend choice changes speed/size |
| libjxl | C++ | JPEG XL codec | — |
| LibRaw / RawSpeed | C++ | Camera raw decoding | — |
| Windows Win32 IO | C | `CreateFileW`, overlapped IO, IOCP | `FILE_FLAG_*` hints, `FlushFileBuffers` |
| io_uring / liburing | C | Linux async IO | Submission/completion queues, fixed files/buffers |
| mmap / MapViewOfFile | OS | Memory-mapped IO | Page faults vs copies trade-off |
| DirectStorage | Windows/GPU | NVMe→GPU asset streaming | Relevant for game/3D asset pipelines, not still-image export per se |
| sendfile / CopyFile2 | OS | Kernel copy offload | Copies without userspace transform |

## 3. Compression for byte streams (not image codecs)

Useful for intermediate frames, archives, sidecars and transport:

| Algorithm | Node support | Traits |
|---|---|---|
| Deflate/zlib | `zlib.createGzip` / `createDeflate` | Universal, moderate speed/ratio; levels 1–9 |
| Brotli | `zlib.createBrotliCompress` | Better ratio at high quality; slower; web-native |
| Zstandard | `zlib.createZstdCompress` (Node ≥ 22.15/23.7, stable in 24) | Fast, wide speed/ratio range; modern default for new systems |
| LZ4 | external/native | Very fast, lower ratio |
| LZMA/XZ | external/native | High ratio, slow |

Image codecs already compress pixel data; applying gzip/zstd to an encoded
JPEG/AVIF file usually wastes CPU for ~0% gain. Byte-stream compression is
for raw/intermediate data, metadata and archives. Experiment 001 measures
this explicitly.

## 4. Future native experiment stack

For experiments 003/004 the likely toolchain on this machine:

- C++20 + CMake (CMake 4.x available; no compiler checked yet — Visual Studio
  Build Tools or clang will be required).
- vcpkg or prebuilt binaries for libjpeg-turbo, libpng, libwebp, libavif,
  libjxl.
- A thin C ABI benchmark harness emitting the same JSON schema as the Node
  experiments, so results are directly comparable.
- Optional Rust lane (`image`, `turbojpeg`, `rav1e`, `oxipng`) once a Rust
  toolchain is installed.

## 5. Selection cheat-sheet (provisional, to be validated)

- **Fastest JPEG encode/decode on x86**: libjpeg-turbo with SIMD.
- **Smallest JPEG without changing compatibility**: mozjpeg-style
  optimization / `jpegtran`/`jpegoptim` passes.
- **Best lossless graphics size**: oxipng (PNG) or JXL lossless.
- **Best photo size at high quality**: AVIF or JXL, if encode time and
  ecosystem allow; WebP is the safe middle ground.
- **Lowest memory for huge images**: libvips-style streaming/tiled
  processing, not decode-whole-image.
- **Fastest file copy with no transform**: OS copy (`CopyFile2`,
  `copy_file_range`, `sendfile`), not read+write loops.
- **Durable export**: temp file + fsync + atomic rename (+ fsync directory
  on Linux for the rename itself).
