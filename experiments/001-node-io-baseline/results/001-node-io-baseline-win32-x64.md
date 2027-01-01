# Experiment 001 — Node IO + compression baseline

Generated: 2027-01-01T14:09:49.006Z  
Schema: `image-io-research/bench-result/v1`

## Environment

- Runtime: Node v24.14.0 (win32/x64)
- OS: win32 10.0.26300
- CPU: 13th Gen Intel(R) Core(TM) i7-13700KF — 24 logical cores
- Memory: 31.85 GiB

## Parameters

- Workload: 32 MiB per file, pattern `mixed`, seed 20260101
- Iterations: 5 measured (+ 1 warm-up)
- Stream chunk size: 1.00 MiB
- Cache state: **warm page cache** unless a scenario note says otherwise

## Timing

| Scenario | Kind | Runs | Median ms | Min ms | Mean ms | p95 ms | Throughput MiB/s (median) |
|---|---|---:|---:|---:|---:|---:|---:|
| `write-file` | write | 5 | 14.57 | 12.87 | 14.38 | 15.42 | 2196.14 |
| `write-stream` | write | 5 | 12.29 | 12.08 | 12.65 | 13.55 | 2604.80 |
| `write-fd` | write | 5 | 12.33 | 11.21 | 12.06 | 12.65 | 2594.66 |
| `write-file-fsync` | write-durable | 5 | 82.52 | 81.73 | 89.71 | 109.77 | 387.78 |
| `copy-file` | copy | 5 | 7.74 | 7.57 | 7.79 | 8.08 | 4134.90 |
| `read-file` | read | 5 | 13.89 | 13.11 | 14.01 | 15.23 | 2303.48 |
| `read-stream` | read | 5 | 13.83 | 12.64 | 14.42 | 16.45 | 2313.64 |
| `read-file-sha256` | read-verify | 5 | 28.85 | 26.38 | 28.29 | 29.58 | 1109.03 |
| `gzip-level-1` | compress-gzip | 5 | 282.53 | 259.71 | 279.96 | 295.56 | 113.26 |
| `gzip-level-6` | compress-gzip | 5 | 344.64 | 313.57 | 350.48 | 400.25 | 92.85 |
| `gzip-level-9` | compress-gzip | 5 | 667.41 | 651.20 | 671.80 | 689.65 | 47.95 |
| `brotli-q1` | compress-brotli | 5 | 64.88 | 64.62 | 65.27 | 66.18 | 493.26 |
| `brotli-q5` | compress-brotli | 5 | 214.01 | 206.28 | 213.37 | 218.94 | 149.52 |
| `brotli-q11` | compress-brotli | 2 | 31385.39 | 29191.59 | 31385.39 | 33359.81 | 1.02 |
| `zstd-level-1` | compress-zstd | 5 | 38.24 | 36.97 | 39.51 | 43.32 | 836.89 |
| `zstd-level-3` | compress-zstd | 5 | 58.77 | 49.85 | 57.28 | 62.29 | 544.45 |
| `zstd-level-9` | compress-zstd | 5 | 65.60 | 64.22 | 66.93 | 70.11 | 487.82 |

## Size and resources

| Scenario | Input | Output | Ratio out/in | RSS after (MiB) | Notes |
|---|---:|---:|---:|---:|---|
| `write-file` | 32.00 MiB | 32.00 MiB | 1.0000 | 78.6 | buffered write; completes at page-cache handoff |
| `write-stream` | 32.00 MiB | 32.00 MiB | 1.0000 | 79.3 | drain-aware chunked writes |
| `write-fd` | 32.00 MiB | 32.00 MiB | 1.0000 | 79.6 | one awaited write per chunk |
| `write-file-fsync` | 32.00 MiB | 32.00 MiB | 1.0000 | 79.7 | includes fsync/FlushFileBuffers; durable on power loss |
| `copy-file` | 32.00 MiB | 32.00 MiB | 1.0000 | 79.9 | implementation/kernel dependent; no userspace transform |
| `read-file` | 32.00 MiB | - | - | 144.4 | warm page cache |
| `read-stream` | 32.00 MiB | - | - | 133.7 | for-await loop; warm page cache |
| `read-file-sha256` | 32.00 MiB | - | - | 144.7 | read plus full-content hash |
| `gzip-level-1` | 32.00 MiB | 14.81 MiB | 0.4627 | 137.3 | read → gzip → write pipeline |
| `gzip-level-6` | 32.00 MiB | 14.39 MiB | 0.4498 | 118.5 | read → gzip → write pipeline |
| `gzip-level-9` | 32.00 MiB | 14.39 MiB | 0.4498 | 100.9 | read → gzip → write pipeline |
| `brotli-q1` | 32.00 MiB | 14.24 MiB | 0.4451 | 107.0 | read → brotli → write pipeline |
| `brotli-q5` | 32.00 MiB | 14.15 MiB | 0.4421 | 90.8 | read → brotli → write pipeline |
| `brotli-q11` | 32.00 MiB | 14.24 MiB | 0.4449 | 93.8 | max quality; very slow encoder; measured iterations reduced to 2 |
| `zstd-level-1` | 32.00 MiB | 14.24 MiB | 0.4450 | 107.2 | read → zstd → write pipeline |
| `zstd-level-3` | 32.00 MiB | 14.24 MiB | 0.4450 | 123.4 | read → zstd → write pipeline |
| `zstd-level-9` | 32.00 MiB | 14.18 MiB | 0.4430 | 204.0 | read → zstd → write pipeline |

## How to read these numbers

- These are **warm-cache, local-disk, single-stream** measurements; they
  characterize the Node IO/compression stack, not peak device throughput.
- `write-file` / `write-stream` / `write-fd` return once bytes are in the OS
  page cache. `write-file-fsync` additionally forces durability.
- Compression scenarios are end-to-end file → compressed file pipelines
  (read + compress + write); their throughput uses the **input** byte count.
- Synthetic `mixed` data is only moderately compressible; run with
  `--pattern gradient` or `--pattern noise` to bracket the range.
- Re-run on cold cache / other machines and commit the additional result
  files. See `docs/benchmark-methodology.md`.
