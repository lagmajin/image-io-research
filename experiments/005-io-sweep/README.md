# 005 — Chunk size, concurrency & durability sweep

**Question.** When moving many image bytes through Node.js, which IO
parameters actually matter: write/read chunk size, number of concurrent
operations, the libuv thread pool, or the fsync policy?

Experiment [001](../001-node-io-baseline/) compared *strategies* at one
fixed configuration. This experiment sweeps the parameters that practitioners
tune and records the resulting throughput.

## Groups

### 1. Chunk-size sweep

One 64 MiB synthetic file (warm cache), chunk sizes
`4, 16, 64, 256, 1024, 4096 KiB`, across:

- `chunk-write-stream-*` — `createWriteStream` with back-pressure,
- `chunk-write-fd-*` — `FileHandle.write` loop,
- `chunk-read-stream-*` — chunked `createReadStream` consumption.

### 2. Concurrency sweep

A batch of **64 files × 1 MiB** (≈64 MiB total). A bounded pool runs
`writeFile` / `readFile` with concurrency `1, 2, 4, 8, 16, 24`.

Node's file IO runs on **libuv's thread pool, which defaults to 4 threads**.
The in-process sweep therefore plateaus around 4 concurrent blocking
operations. To expose that ceiling without restarting your shell, the
benchmark re-runs the concurrency group in a **child process** with
`UV_THREADPOOL_SIZE=24` (`-uv24` scenario IDs).

### 3. Durability policy

**32 files × 2 MiB**, three policies:

- `durability-buffered` — sequential `writeFile` (page-cache handoff),
- `durability-fsync-each` — open → write → `sync()` → close per file,
- `durability-fsync-batch` — write all files, then sync all handles
  (separates the write phase from the flush phase).

## Run

```bash
node experiments/005-io-sweep/src/bench.mjs
# or: npm run bench:005 (from repo root) / npm run bench (here)

npm run smoke   # 4 MiB, tiny batch, 1 iteration, no result files
```

Key flags:

```text
--total-mb N               Total payload size (default 64)
--iterations N             Measured iterations (default 5)
--file-count N             Batch file count (default 64)
--durability-files N       Durability batch count (default 32)
--uv-threadpool N          Pool size for the child comparison (default 24)
--no-threadpool-compare    Skip the elevated-pool child process
--smoke                    Tiny fast run (implies --no-save)
```

## Output

```
results/005-io-sweep-<platform>-<arch>.json   # all samples + parameters
results/005-io-sweep-<platform>-<arch>.md     # grouped tables
```

## Interpretation caveats

- **Warm page cache** again: this measures the Node/libuv/OS software stack
  and memory bandwidth, not NAND speed. Cold-cache and direct-IO numbers
  need the native lane (experiment 004).
- The same file content is reused across batch files; this isolates IO
  mechanics and does not model per-image content or codec work.
- The child-process pool comparison changes only `UV_THREADPOOL_SIZE`; the
  child reuses the same workload and writes a temporary JSON that the parent
  merges into the final result.
- fsync behavior is filesystem/device specific. On Windows it maps to
  `FlushFileBuffers`; results on NTFS/NVMe will not match network shares or
  Linux ext4.

## Next

- Experiment 004 (native IO): io_uring / IOCP / overlapped, queue depth and
  direct IO, with the same JSON schema.
- Experiment 007 (batch pipeline): add decode/encode stages and worker
  threads so concurrency includes CPU work, not just file IO.
