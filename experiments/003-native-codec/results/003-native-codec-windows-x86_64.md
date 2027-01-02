# Experiment 003 — D-native codec shootout

Generated (local timestamp): 20270102T145130.5152908  
Runtime: native D (dmd 2114) + gamut 3.5.4  
Corpus: kodak-lossless-true-color (24 images)

## Aggregate (median across images; totals summed over corpus)

| Setting | Format | Lossless | Engine | Median bytes | Total bytes | bpp | Encode ms | Decode ms | PSNR median | PSNR min |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| `jpeg-q60-stb-d` | jpeg | no | gamut-vendored-stb-D-port | 47.3 KiB | 1.16 MiB | 0.933 | 12.12 | 23.35 | 33.19 dB | 28.43 |
| `jpeg-q75-stb-d` | jpeg | no | gamut-vendored-stb-D-port | 62.8 KiB | 1.53 MiB | 1.233 | 12.88 | 23.96 | 34.64 dB | 30.47 |
| `jpeg-q85-stb-d` | jpeg | no | gamut-vendored-stb-D-port | 86.3 KiB | 2.08 MiB | 1.699 | 13.85 | 24.82 | 36.45 dB | 33.10 |
| `jpeg-q95-stb-d` | jpeg | no | gamut-vendored-stb-D-port | 193.0 KiB | 4.57 MiB | 3.908 | 24.44 | 24.08 | 42.44 dB | 40.56 |
| `png-gamut-d` | png | yes | gamut/miniz | 639.8 KiB | 15.21 MiB | 13.206 | 146.70 | 15.02 | ∞ | - |
| `qoi-gamut-d` | qoi | yes | gamut-qoi | 659.4 KiB | 15.74 MiB | 13.562 | 8.18 | 6.32 | ∞ | - |

## Notes

- Pure D pipeline: gamut decodes the source PNG and re-decodes outputs; the JPEG
  encoder is the D translation of stb_image_write bundled in gamut (quality sweep).
- stb JPEG applies chroma subsampling for quality <= 90; this differs from experiment
  006's explicit 4:2:0 sharp settings, so compare PSNR/size curves, not single points.
- No AVIF/WebP native D encoder is used here; optimized native libraries
  (libjpeg-turbo/libavif) remain a future lane. This result is the portable D baseline.
- Times are single-image warm in-process values; corpus medians are the headline.

