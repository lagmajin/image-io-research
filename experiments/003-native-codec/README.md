# 003 — Native D codec shootout (no C++)

**Question.** What does a fully native **D** image codec stack deliver on the
same Kodak photos used by [006](../006-corpus-codec/), and how does it compare
to the Node/sharp/libvips numbers on the same machine?

This lane intentionally uses **no C++**. The codec library is
[`gamut` 3.5.x](https://code.dlang.org/packages/gamut), a pure-D image library;
its JPEG encoder is a D translation of `stb_image_write`, which is called
directly here to expose the quality parameter that gamut's high-level
`saveToMemory` does not forward. PNG/QOI use gamut's own encoders.

## Stack

- DMD `v2.114` (also builds with LDC/GDC in principle),
- `gamut ~> 3.5.4` (dub fetches `miniz` and `intel-intrinsics`),
- same 24-image Kodak corpus as 006, SHA-256 verified,
- the same measurement idea: per image × setting encode/decode time, bytes,
  bits-per-pixel and RGB PSNR.

## Settings

| ID | Format | Notes |
|---|---|---|
| `jpeg-q60/75/85/95-stb-d` | JPEG | D-port stb encoder, explicit quality via direct call |
| `png-gamut-d` | PNG | gamut/miniz default compression |
| `qoi-gamut-d` | QOI | gamut's fast lossless QOI encoder |

AVIF/WebP and libjpeg-turbo/mozjpeg are **not** part of this lane yet; they
need external C libraries/bindings and are tracked as future work.

## Build and run

```powershell
# from experiments/003-native-codec
dub build --build=release

# full run requires the Kodak corpus:
node ../../scripts/fetch-corpus.mjs --update-manifest      # one time, from repo root
.\build\exp-003-native-codec.exe                           # full benchmark
.\build\exp-003-native-codec.exe --smoke                  # 2 synthetic images, no save
```

Options: `--smoke`, `--no-save`, `--images N`, `--corpus DIR`, `--results DIR`.

The program looks for the corpus at `../../data/corpus/kodak` (the default
when run from this package directory) and verifies hashes against
[`../006-corpus-codec/manifests/kodak.json`](../006-corpus-codec/manifests/kodak.json).

## Output

```
results/003-native-codec-windows-x86_64.json   # environment + aggregate + 144 rows
results/003-native-codec-windows-x86_64.md    # aggregate table
```

The JSON uses the same `aggregate[] + rows[]` shape as experiment 006, so the
repository validator accepts both.

## First result (this machine)

At matched quality the D JPEG sizes/PSNR are nearly identical to sharp's
libjpeg-turbo path (q75: ~62.8 KiB / 34.6 dB D vs 58.4 KiB / 34.7 dB sharp),
but the pure-D codec is slower: roughly **3× encode** and **6.5× decode** at
768×512 in this setup. See
[`../../docs/findings/2027-01-02-native-d-codec-io.md`](../../docs/findings/2027-01-02-native-d-codec-io.md).
