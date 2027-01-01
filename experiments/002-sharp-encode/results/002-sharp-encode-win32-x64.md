# Experiment 002 — sharp/libvips encode pipeline

Generated: 2027-01-01T14:13:56.301Z  
Schema: `image-io-research/bench-result/v1`

## Environment

- Runtime: Node v24.14.0 (win32/x64)
- OS: win32 10.0.26300
- CPU: 13th Gen Intel(R) Core(TM) i7-13700KF — 24 logical cores
- Memory: 31.85 GiB
- sharp: 0.35.6
- libvips: 8.18.8
- libvips concurrency: 24 (operation cache disabled)
- Encoder output support detected: dz, gif, heif, jpeg, png, raw, tiff, vips, webp

## Parameters

- Image: 2560×1440 (3.69 MP), synthetic photoish RGB (3 channels)
- Measured iterations: 3 (+ 1 warm-up)
- AVIF effort: 4
- Source file for file-based scenarios: 2560×1440 JPEG q92, 1.09 MiB
- Cache state: warm page cache; libvips operation cache OFF

## Timing (median of repeated runs)

| Scenario | Kind | Runs | Median ms | Min ms | Mean ms | p95 ms | MPix/s (median) | Output |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `decode-jpeg-to-raw` | decode | 3 | 32.92 | 32.74 | 33.32 | 34.16 | 111.99 | 10.55 MiB |
| `encode-buffer:jpeg-q80` | encode-buffer | 3 | 28.51 | 24.38 | 27.47 | 29.41 | 129.30 | 502.54 KiB |
| `encode-write:jpeg-q80` | encode-write | 3 | 26.57 | 24.06 | 26.13 | 27.65 | 138.73 | 502.54 KiB |
| `to-file:jpeg-q80` | to-file | 3 | 44.28 | 43.84 | 44.34 | 44.83 | 83.25 | 449.23 KiB |
| `encode-buffer:jpeg-q85-moz` | encode-buffer | 3 | 377.71 | 364.18 | 374.83 | 382.12 | 9.76 | 436.86 KiB |
| `encode-write:jpeg-q85-moz` | encode-write | 3 | 356.93 | 340.28 | 367.00 | 399.09 | 10.33 | 436.86 KiB |
| `to-file:jpeg-q85-moz` | to-file | 3 | 420.38 | 385.48 | 410.01 | 423.78 | 8.77 | 441.89 KiB |
| `encode-buffer:webp-q80` | encode-buffer | 3 | 343.68 | 305.14 | 332.31 | 347.68 | 10.73 | 570.45 KiB |
| `encode-write:webp-q80` | encode-write | 3 | 338.20 | 331.38 | 338.61 | 345.43 | 10.90 | 570.45 KiB |
| `to-file:webp-q80` | to-file | 3 | 381.10 | 369.63 | 385.73 | 403.92 | 9.67 | 627.40 KiB |
| `encode-buffer:avif-q50-e4` | encode-buffer | 3 | 346.16 | 331.96 | 343.92 | 352.90 | 10.65 | 55.40 KiB |
| `encode-write:avif-q50-e4` | encode-write | 3 | 343.21 | 339.92 | 342.85 | 345.19 | 10.74 | 55.40 KiB |
| `to-file:avif-q50-e4` | to-file | 3 | 451.95 | 436.67 | 462.63 | 494.54 | 8.16 | 57.36 KiB |
| `encode-buffer:png-l6` | encode-buffer | 3 | 200.42 | 191.06 | 198.72 | 204.25 | 18.39 | 9.33 MiB |
| `encode-write:png-l6` | encode-write | 3 | 207.57 | 173.08 | 196.27 | 208.09 | 17.76 | 9.33 MiB |
| `to-file:png-l6` | to-file | 3 | 221.37 | 211.45 | 219.91 | 226.35 | 16.65 | 9.23 MiB |
| `stream:jpeg-q80` | stream | 3 | 33.36 | 31.71 | 33.05 | 33.99 | 110.49 | 449.23 KiB |
| `stream:webp-q80` | stream | 3 | 357.68 | 346.66 | 357.95 | 368.32 | 10.31 | 627.40 KiB |

## Encode vs write split (encode-write scenarios)

| Scenario | Encode median ms | Write median ms | Total median ms | Encoded bytes |
|---|---:|---:|---:|---:|
| `encode-write:jpeg-q80` | 25.78 | 0.78 | 26.57 | 502.54 KiB |
| `encode-write:jpeg-q85-moz` | 356.32 | 0.59 | 356.93 | 436.86 KiB |
| `encode-write:webp-q80` | 337.50 | 0.76 | 338.20 | 570.45 KiB |
| `encode-write:avif-q50-e4` | 342.70 | 0.51 | 343.21 | 55.40 KiB |
| `encode-write:png-l6` | 203.72 | 3.85 | 207.57 | 9.33 MiB |

## Size relative to the JPEG source

| Scenario | Output bytes | Ratio vs source JPEG |
|---|---:|---:|
| `encode-buffer:jpeg-q80` | 502.54 KiB | 0.450× |
| `encode-write:jpeg-q80` | 502.54 KiB | 0.450× |
| `to-file:jpeg-q80` | 449.23 KiB | 0.402× |
| `encode-buffer:jpeg-q85-moz` | 436.86 KiB | 0.391× |
| `encode-write:jpeg-q85-moz` | 436.86 KiB | 0.391× |
| `to-file:jpeg-q85-moz` | 441.89 KiB | 0.395× |
| `encode-buffer:webp-q80` | 570.45 KiB | 0.511× |
| `encode-write:webp-q80` | 570.45 KiB | 0.511× |
| `to-file:webp-q80` | 627.40 KiB | 0.561× |
| `encode-buffer:avif-q50-e4` | 55.40 KiB | 0.050× |
| `encode-write:avif-q50-e4` | 55.40 KiB | 0.050× |
| `to-file:avif-q50-e4` | 57.36 KiB | 0.051× |
| `encode-buffer:png-l6` | 9.33 MiB | 8.548× |
| `encode-write:png-l6` | 9.33 MiB | 8.548× |
| `to-file:png-l6` | 9.23 MiB | 8.462× |
| `stream:jpeg-q80` | 449.23 KiB | 0.402× |
| `stream:webp-q80` | 627.40 KiB | 0.561× |

## Caveats

- The source is **synthetic** (smooth gradients + deterministic noise);
  absolute sizes and encode times do not represent a real photo corpus.
- Quality settings are **not matched across codecs**; q80 JPEG, q80 WebP
  and q50 AVIF are different visual quality levels. Rate–distortion
  comparison is experiment 006.
- `encode-buffer` measures codec work to memory; `encode-write` adds the
  file write; `to-file` includes JPEG decode + encode + write inside
  libvips/sharp; `stream` exercises the streaming pipeline.
- All pixel paths use 3-channel RGB so raw and JPEG-decoded paths match;
  alpha/transparency is not exercised here.
- `encode-buffer`/`encode-write` encode the **original** synthetic pixels,
  while `to-file`/`stream` first decode the q92 JPEG source. JPEG compression
  removes high-frequency detail, so identical encoder settings yield different
  sizes (here JPEG q80: 502.54 KiB from raw vs 449.23 KiB from the decoded
  source). Matching `to-file` and `stream` byte sizes confirm deterministic output.
- The prebuilt libvips reports mozjpeg as its JPEG implementation; the
  `jpeg-q85-moz` scenario additionally enables mozjpeg optimization
  presets (trellis/optimized scans), which explains its large time cost.
- MPix/s uses the source pixel count for every scenario, including decode.
- Results are machine-specific (CPU, libvips build, thread count). Commit
  result files from other machines with a machine-labeled filename.
