# Fourth-round findings — native D codec (003) and Win32/IOCP IO (004)

Date: 2027-01-02
Machine: Windows 11 (10.0.26300), i7-13700KF (16C/24T), 32 GiB, SATA SSD (V:,
512-byte sectors) + NVMe, Node results and D results measured on the same box.
Toolchain: **DMD v2.114.0 + dub 1.43.0**, no C++ used. Codec library:
[`gamut 3.5.4`](https://code.dlang.org/packages/gamut) (pure D; its JPEG encoder
is a D port of `stb_image_write`).

Results:

- [`../../experiments/003-native-codec/results/003-native-codec-windows-x86_64.md`](../../experiments/003-native-codec/results/003-native-codec-windows-x86_64.md)
- [`../../experiments/004-native-io/results/004-native-io-windows-x86_64.md`](../../experiments/004-native-io/results/004-native-io-windows-x86_64.md)

## 1. D-native codec vs sharp/libvips on the same 24 photos

Median per image over the verified Kodak corpus:

| Setting | D size | sharp size (006) | D PSNR | sharp PSNR | D encode | sharp encode | D decode | sharp decode |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| JPEG q60 | 47.3 KiB | 43.3 KiB | 33.19 dB | 33.29 dB | 12.1 ms | 4.1 ms | 23.4 ms | 3.6 ms |
| JPEG q75 | 62.8 KiB | 58.4 KiB | 34.64 dB | 34.74 dB | 12.9 ms | 4.4 ms | 24.0 ms | 3.7 ms |
| JPEG q85 | 86.3 KiB | 81.3 KiB | 36.45 dB | 36.54 dB | 13.9 ms | 4.6 ms | 24.8 ms | 3.8 ms |
| JPEG q95 | 193.0 KiB | 151.8 KiB | 42.44 dB | 40.83 dB | 24.4 ms | 5.2 ms | 24.1 ms | 4.3 ms |
| PNG lossless | 639.8 KiB | 736.8 KiB | ∞ | ∞ | 146.7 ms | 23.7 ms | 15.0 ms | 6.0 ms |
| QOI (D only) | 659.4 KiB | — | ∞ | — | 8.2 ms | — | 6.3 ms | — |

Interpretation:

- **Size and quality are comparable; the optimized C codec is much faster.**
  At q75 the D JPEG is only ~7.5% larger with the same PSNR, but encoding is
  ~3× slower and decoding ~6.5× slower than libjpeg-turbo through sharp.
- At q95 the D/stb encoder emits notably larger files (193 vs 152 KiB); its
  quality tables and chroma policy differ from libjpeg-turbo, so high-quality
  points should not be compared one-to-one.
- **The pure-D PNG encoder (miniz) produced smaller files than sharp's default
  PNG** here (640 vs 737 KiB) but took ~6× longer; stronger filtering choices
  can beat defaults even without native code.
- QOI is the speed winner in D: ~8 ms encode / ~6 ms decode for ~0.4 MP photos,
  though its size (~13.6 bpp) is only comparable to PNG on photographic content.
- This is a portable-D baseline, **not** the final word on native codecs:
  linking libjpeg-turbo/libavif (via D's C-interop, still no C++ code in this
  repo's benchmark) is the obvious next lane.

## 2. Native Win32 IO: chunk knee, direct-IO penalty, IOCP plateau

64 MiB per scenario, median of 5:

| Regime | 4 KiB | 64 KiB | 256 KiB | 1 MiB |
|---|---:|---:|---:|---:|
| buffered write MiB/s | 764 | 2117 | 2335 | 2274 |
| buffered read MiB/s | 1392 | 3929 | 4257 | 4257 |
| **direct** write MiB/s | **65** | 336 | 429 | 458 |
| **direct** read MiB/s | **38** | 185 | 326 | 429 |

- The buffered knee is again around 64–256 KiB, matching the Node findings.
- **Synchronous direct IO is dominated by per-IO latency**: 4 KiB direct writes
  took ~983 ms for 64 MiB and reads ~1686 ms. With no queue depth each 4 KiB
  request round-trips to the SATA SSD. At 1 MiB blocks throughput approaches
  the device's real ~430 MiB/s range.
- Durability confirmed the Node result: buffered ~2330 MiB/s vs per-file
  `FlushFileBuffers` ~337 and flush-all-after-write ~325 MiB/s. Reordering
  flushes does not reduce the number of independent flushes.
- **IOCP overlapped batch (64 × 1 MiB, warm cache)** ran at ~4.2–4.4 GB/s with
  essentially no scaling from window 1 to 16. At page-cache speed a single
  outstanding 1 MiB buffered request is enough; IOCP's benefit appears with
  many **direct/cold** outstanding requests, which is experiment 004 v2.

## 3. D-specific engineering note

A first direct-IO run failed with Win32 error 1784
(`ERROR_INVALID_USER_BUFFER`). The cause was a D scoping bug, not alignment:
the aligned buffer's `scope(exit) VirtualFree(...)` was declared **inside the
`if (direct)` block**, so it ran at the end of that block — freeing the buffer
before the write loop. Moving cleanup to function scope fixed it. Lesson:
`scope(exit)` is block-scoped exactly like C++ RAII destructors, but the block
boundary is easy to misread during a port.

## 4. Reproduction

```powershell
# codec
cd experiments/003-native-codec
dub build --build=release
.\build\exp-003-native-codec.exe            # needs the fetched Kodak corpus

# IO
cd ..\004-native-io
dub build --build=release
.\build\exp-004-native-io.exe
```

Both support `--smoke` (synthetic/tiny, no result writes) and emit the shared
JSON schema validated by `scripts/validate-results.mjs`.
