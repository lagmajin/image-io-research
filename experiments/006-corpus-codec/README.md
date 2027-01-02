# 006 — Real-corpus codec sweep with size, time and PSNR

**Question.** On a standard set of real photographs, what does the
speed/size/quality frontier actually look like for JPEG (stock and
mozjpeg-style), WebP, AVIF and lossless PNG?

Experiment [002](../002-sharp-encode/) measured the pipeline mechanics on one
synthetic image. This experiment runs **every codec setting on every image**
of the Kodak Lossless True Color suite, decodes the result, and computes
RGB PSNR against the lossless original.

## Corpus

The [Kodak Lossless True Color Image Suite](https://r0k.us/graphics/kodak/)
is 24 photographic PNG images (768×512 or 512×768). The images are **not
committed** (see [`../../data/README.md`](../../data/README.md)); fetch and
verify them once:

```bash
node scripts/fetch-corpus.mjs --update-manifest
```

The committed [`manifests/kodak.json`](manifests/kodak.json) contains byte
sizes and SHA-256 hashes; the benchmark re-hashes every image before running
and refuses to run on mismatch.

Without the corpus, `--source synthetic` (the `--smoke` default) generates
two small images so the harness and CI can run without downloads.

## Settings

| Format | Settings |
|---|---|
| JPEG (libjpeg-turbo/mozjpeg build) | q60, q75, q85, q95 (all explicit 4:2:0), plus q75 with mozjpeg optimization presets |
| WebP | q60, q75, q85, q95 |
| AVIF (libaom) | q40 / q55 / q70 at effort 4 |
| PNG | lossless compression level 6 |

JPEG XL is skipped automatically when the bundled libvips lacks JXL output
(as in sharp 0.35 prebuilt binaries).

## Metrics

For every image × setting:

- encoded **bytes** and **bits per pixel**,
- **encode ms** (median of `--iterations`, default 1),
- **decode ms** back to raw RGB,
- **PSNR dB** of decoded RGB vs the original PNG pixels
  (`∞` / `null` for lossless PNG),

then aggregated per setting across the corpus (median and total bytes).

## Run

```bash
# 1. fetch the corpus (once)
node scripts/fetch-corpus.mjs --update-manifest

# 2. full benchmark (24 images × 13 settings)
npm run bench            # from this directory
# or: npm run bench:006  # from repo root

npm run smoke            # synthetic 2-image fast check
```

Flags: `--source kodak|synthetic`, `--images N` (limit the first N images),
`--iterations N`, `--no-save`, `--smoke`.

## Output

```
results/006-corpus-codec-<platform>-<arch>.json   # environment + every row
results/006-corpus-codec-<platform>-<arch>.csv    # one row per image × setting
results/006-corpus-codec-<platform>-<arch>.md    # aggregate tables
```

## Reading the results

- Compare **three axes together**: bytes/bpp, encode/decode time and PSNR.
  Equal quality-factor numbers across codecs are not equal quality.
- PSNR is computed against the decoded lossless PNG, not the sensor data; it
  is a useful objective proxy but not perceptual (SSIM/Butteraugli remain
  future work).
- The Kodak set is the canonical compression corpus but is small,
  photo-only and somewhat clean. Screenshots, graphics, text, alpha, HDR and
  high-noise images can rank codecs differently.
- Encode times are single-image warm in-process timings. Batch throughput
  with worker pools is experiment 007; native encoders are experiment 003.

## Next

- Add SSIM and optionally Butteraugli for perceptual quality.
- Sweep AVIF/JXL effort and JPEG chroma subsampling.
- Add a second corpus (screen/graphics) with a committed manifest.
- Feed the CSV into charts or a small report page.
