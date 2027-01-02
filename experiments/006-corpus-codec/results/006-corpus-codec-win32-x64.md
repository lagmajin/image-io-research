# Experiment 006 — real-corpus codec sweep with PSNR

Generated: 2027-01-02T05:06:42.126Z  
Schema: `image-io-research/bench-result/v1`

## Environment

- Runtime: Node v24.14.0 (win32/x64)
- CPU: 13th Gen Intel(R) Core(TM) i7-13700KF — 24 logical cores
- sharp: 0.35.6 / libvips 8.18.8 (concurrency 24)

## Corpus and parameters

- Corpus: **Kodak Lossless True Color** — 24 images (768×512 / 512×768), original PNG total 14.68 MiB
- Integrity: every image SHA-256 verified against `manifests/kodak.json`
- Encode timing: 1 iteration(s) per image/setting; median across images is the headline statistic
- Quality metric: RGB PSNR of decoded output vs the original lossless PNG
- JPEG uses explicit 4:2:0 chroma subsampling; quality factors are NOT cross-codec quality matches

## Aggregate results (median across images; total = sum over corpus)

| Setting | Format | Lossless | Median bytes | Total bytes | bpp (median) | Encode ms (median) | Decode ms (median) | PSNR (median) | PSNR min |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| `jpeg-q60-420` | jpeg | no | 43.26 KiB | 1.13 MiB | 0.901 | 4.08 | 3.55 | 33.29 dB | 28.46 |
| `jpeg-q75-420` | jpeg | no | 58.43 KiB | 1.51 MiB | 1.217 | 4.37 | 3.65 | 34.74 dB | 30.51 |
| `jpeg-q85-420` | jpeg | no | 81.29 KiB | 2.06 MiB | 1.694 | 4.64 | 3.75 | 36.54 dB | 33.16 |
| `jpeg-q95-420` | jpeg | no | 151.79 KiB | 3.72 MiB | 3.162 | 5.15 | 4.25 | 40.83 dB | 38.00 |
| `jpeg-q75-moz-420` | jpeg | no | 46.11 KiB | 1.20 MiB | 0.961 | 33.76 | 4.74 | 34.25 dB | 29.03 |
| `webp-q60` | webp | no | 33.86 KiB | 948.87 KiB | 0.705 | 32.26 | 9.96 | 33.97 dB | 31.67 |
| `webp-q75` | webp | no | 41.99 KiB | 1.12 MiB | 0.875 | 34.47 | 10.40 | 35.14 dB | 33.02 |
| `webp-q85` | webp | no | 65.94 KiB | 1.71 MiB | 1.374 | 38.83 | 11.99 | 37.81 dB | 36.11 |
| `webp-q95` | webp | no | 135.83 KiB | 3.29 MiB | 2.830 | 48.72 | 14.45 | 42.11 dB | 38.81 |
| `avif-q40-e4` | avif | no | 15.93 KiB | 459.68 KiB | 0.332 | 145.94 | 20.60 | 31.93 dB | 26.37 |
| `avif-q55-e4` | avif | no | 32.57 KiB | 872.86 KiB | 0.679 | 185.47 | 21.78 | 35.07 dB | 30.22 |
| `avif-q70-e4` | avif | no | 58.38 KiB | 1.47 MiB | 1.216 | 223.18 | 26.25 | 38.43 dB | 35.08 |
| `png-l6` | png | yes | 736.75 KiB | 17.72 MiB | 15.349 | 23.65 | 5.97 | ∞ (lossless) | - |

## How to read this

- Each codec setting is measured on **every** image; the table reports the
  median per-image size/time/PSNR plus the corpus total, so a single odd image
  cannot dominate. Per-image rows are in the CSV and JSON.
- **PSNR here is vs the original PNG**, which is the lossless reference for
  the Kodak corpus. Higher PSNR is better, but PSNR does not perfectly track
  perceived quality (SSIM/Butteraugli remain future work).
- The real trade-off is the three-way frontier of **size (bpp), time and
  quality (PSNR)**. Do not compare raw quality factors across formats.
- Encode times are single-image, warm, in-process numbers; batch throughput
  and worker-pool scaling are experiment 007.
- The Kodak set is small and photo-only (24 images). It is the standard
  compression-research corpus, but conclusions about screenshots, graphics,
  alpha or HDR need additional corpora.
