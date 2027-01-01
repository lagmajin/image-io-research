# 002 — sharp / libvips encode pipeline

**Question.** What does the image export pipeline actually cost inside a
modern streaming imaging library — decode, encode, and write — and how do
the common output formats compare on the same pixels?

This experiment uses [`sharp`](https://sharp.pixelplumbing.com/), the Node
binding for [libvips](https://www.libvips.org/), which ships prebuilt
binaries including libvips and the major codecs. It is the fastest way to
get a real codec baseline without a native toolchain.

## What is measured

A deterministic synthetic **photoish** RGB image (smooth gradients plus
seeded fine noise, 3 channels to match JPEG decode output) is generated once.
A high-quality JPEG source is written for the file-based scenarios.

For every output format (JPEG q80, JPEG q85 with mozjpeg-style defaults,
WebP q80, AVIF q50 effort 4, PNG compression level 6, and JPEG XL when the
bundled libvips supports it), three paths are measured:

| Scenario prefix | Path | Includes |
|---|---|---|
| `encode-buffer:` | raw RGBA → encoded `Buffer` | codec only |
| `encode-write:` | raw RGBA → `Buffer` → file | codec + write, with split encode/write timings |
| `to-file:` | source JPEG → sharp → output file | JPEG decode + transform + encode + write |

Additionally:

- `decode-jpeg-to-raw` — JPEG decode to raw scanlines.
- `stream:jpeg-q80`, `stream:webp-q80` — read stream → sharp transform →
  write stream (back-pressured pipeline).

Every scenario records per-run milliseconds, median/min/mean/p95,
megapixels/s, output bytes and RSS. The environment block records sharp and
libvips versions, libvips concurrency and the detected encoder list.

## Run

```bash
cd experiments/002-sharp-encode
npm install

npm run bench          # 2560x1440, 3 iterations
npm run smoke          # 640x480, 1 iteration, no result files
```

Flags:

```text
--width N           Source width (default 2560)
--height N          Source height (default 1440)
--iterations N      Measured iterations (default 3)
--warmup N          Untimed warm-up runs (default 1)
--avif-effort N     AVIF effort 0-10 (default 4)
--no-save           Print Markdown but do not write results/
--smoke             Tiny fast run (implies --no-save)
```

From the repository root: `npm run bench:002` (after installing in this
directory).

## Output

```
results/
├── 002-sharp-encode-win32-x64.json
└── 002-sharp-encode-win32-x64.md
```

## Reading the results correctly

- **Quality factors are not comparable across codecs.** JPEG q80, WebP q80
  and AVIF q50 are different visual quality levels. This experiment measures
  speed and size at *fixed settings*; matched-quality rate–distortion is
  experiment 006.
- **Synthetic content.** Gradients + noise exercise encoders but do not
  reproduce photo statistics, film grain, screenshots or graphics. Absolute
  byte sizes will differ from a real corpus.
- **`to-file` includes decoding the JPEG source**, while `encode-buffer`
  starts from raw pixels. They answer different questions.
- **Channels are aligned at RGB (3).** The raw paths use 3-channel input so
  they are comparable with JPEG-decoded pixels; alpha/transparency and RGBA
  export are deferred to a later experiment.
- **Raw paths and file paths encode different pixels.** `encode-buffer` /
  `encode-write` use the original synthetic pixels; `to-file` / `stream`
  decode the q92 JPEG source first, and JPEG compression has already removed
  some high-frequency detail. Identical settings therefore produce different
  sizes (in the committed run, JPEG q80 gives 502.54 KiB from raw but
  449.23 KiB from the decoded source). The byte-identical `to-file` and
  `stream` outputs confirm encoder determinism.
- **The prebuilt libvips reports mozjpeg as its JPEG implementation.** The
  plain `jpeg-q80` scenario uses fast defaults; `jpeg-q85-moz` additionally
  turns on mozjpeg optimization presets (trellis quantization, optimized
  scans, deringing), trading roughly an order of magnitude more encode time
  for a smaller file.
- **libvips operation cache is disabled** (`sharp.cache(false)`) so repeated
  runs cannot reuse a previous encode/decode operation.
- **Concurrency is left at the sharp default** and recorded. Single-image
  latency and batch throughput are different optimization targets; batch
  behavior is experiment 007.
- AVIF effort has a steep time/quality curve. Sweep it with
  `--avif-effort 0` … `10` and save differently labeled runs if needed.
- JPEG XL appears only if the installed libvips build exposes JXL output;
  otherwise it is listed under "Skipped scenarios".

## Next steps

- Real image corpus with provenance (see [`../../data/README.md`](../../data/README.md)).
- Quality metrics (SSIM/PSNR/Butteraugli) for matched-quality comparison.
- Native codec harness (experiment 003) to remove binding/libvips overhead
  and access encoder-specific tuning.
- Shrink-on-load and resize pipelines.
