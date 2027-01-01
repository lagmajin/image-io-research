# 001 — Node IO + compression baseline

**Question.** With zero third-party dependencies, how do the basic Node.js
file-writing, reading and byte-stream compression strategies compare for
large image-like blobs?

This is the plumbing baseline. It deliberately uses **synthetic byte
patterns**, not real images: image codec behavior is experiment
[002](../002-sharp-encode/) and later native experiments. Here we isolate the
IO and generic compression layers that every export pipeline shares.

## What is measured

| Group | Scenarios |
|---|---|
| Write | `write-file` (`fs.writeFile`), `write-stream` (chunked + back-pressure), `write-fd` (`FileHandle.write` loop), `write-file-fsync` (durable) |
| Copy | `copy-file` (OS-assisted copy) |
| Read | `read-file`, `read-stream`, `read-file-sha256` (read + hash verification) |
| Compress | gzip levels 1/6/9, brotli qualities 1/5/11, zstd levels 1/3/9 (when the runtime supports it) |

Compression scenarios are end-to-end **file → compressor → file** pipelines
using `stream/promises.pipeline`, so they include both read and write.

Every scenario records per-run milliseconds, median/min/mean/p95, throughput
against input bytes, output size, compression ratio and process RSS.

## Run

```bash
# From the repository root:
node experiments/001-node-io-baseline/src/bench.mjs

# Or from this directory:
npm run bench

# Fast smoke check (4 MiB, 1 iteration, no result files):
npm run smoke
```

Useful flags:

```text
--size-mb N        Workload size per file (default 32)
--iterations N     Measured iterations (default 5; brotli-q11 uses 2)
--warmup N         Untimed warm-up runs (default 1)
--chunk-kb N       Stream/fd chunk size (default 1024 KiB)
--pattern P        zero | solid | gradient | mixed | noise (default mixed)
--seed N           Deterministic PRNG seed (default 20260101)
--out-dir DIR      Scratch directory (default <repo>/data/runtime/001-node-io-baseline)
--no-save          Print Markdown but do not write results/
--smoke            Tiny fast run (implies --no-save)
```

To bracket compressibility, run the same command with
`--pattern gradient` (very compressible) and `--pattern noise`
(incompressible).

## Output

```
results/
├── 001-node-io-baseline-win32-x64.json   # full samples + environment
└── 001-node-io-baseline-win32-x64.md      # generated tables
```

The filename follows `<experiment>-<platform>-<arch>`. Re-running on the same
machine updates the files; running on another OS/arch adds new files.

## Important caveats

- **Warm page cache.** The default workload is read/written repeatedly, so
  numbers mostly describe the software stack and memory bandwidth, not raw
  SSD speed. Cold-cache and direct-IO measurements are planned in
  experiment 004/005.
- **Buffered writes are not durable.** `write-file`, `write-stream`,
  `write-fd` and `copy-file` can complete before data reaches the device.
  Compare them with `write-file-fsync` for the durability cost.
- **Synthetic content.** `mixed` is a deterministic gradient/noise blend;
  it is useful for plumbing comparisons but does not predict JPEG/AVIF
  behavior. Do not cite its gzip ratios as image compression results.
- **RSS is process-wide**, not attributable to one scenario; it is a rough
  memory sanity check.
- Node's file IO runs on libuv's thread pool (default 4 threads). This
  experiment is single-stream; concurrent IO is experiment 007.

## Next steps

- Chunk-size sweep (`--chunk-kb` from 64 to 8192) and queue-depth experiments.
- Cold-cache procedure on Windows/Linux.
- Native C++ IO counterpart (experiment 004) emitting the same schema.
- Real image corpora once the dataset policy in [`../../data/README.md`](../../data/README.md)
  is populated.
