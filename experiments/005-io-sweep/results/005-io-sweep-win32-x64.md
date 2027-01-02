# Experiment 005 — chunk size, concurrency and durability sweep

Generated: 2027-01-02T05:00:42.137Z  
Schema: `image-io-research/bench-result/v1`

## Environment

- Runtime: Node v24.14.0 (win32/x64)
- CPU: 13th Gen Intel(R) Core(TM) i7-13700KF — 24 logical cores
- Memory: 31.9 GiB
- libuv file-IO thread pool: **4** (libuv default (UV_THREADPOOL_SIZE unset))

## Parameters

- Total payload per scenario: 64 MiB
- Measured iterations: 5 (+ 1 warm-up)
- Chunk sizes tested: 4, 16, 64, 256, 1024, 4096 KiB
- Concurrency levels: 1, 2, 4, 8, 16, 24
- Batch workload: 64 files × 1.00 MiB
- Durability workload: 32 files × 2.00 MiB
- Cache state: **warm page cache**, local NVMe, single machine

## Chunk-size sweep (single large file)

| Scenario | Runs | Median ms | Min ms | Mean ms | p95 ms | MiB/s (median) | Chunk KiB |
|---|---:|---:|---:|---:|---:|---:|---|
| `chunk-write-stream-4KiB` | 5 | 319.59 | 301.75 | 320.99 | 342.10 | 200.26 | 4 |
| `chunk-write-fd-4KiB` | 5 | 585.87 | 577.71 | 584.73 | 591.21 | 109.24 | 4 |
| `chunk-read-stream-4KiB` | 5 | 521.07 | 511.88 | 521.83 | 535.69 | 122.82 | 4 |
| `chunk-write-stream-16KiB` | 5 | 150.19 | 146.03 | 150.45 | 155.69 | 426.13 | 16 |
| `chunk-write-fd-16KiB` | 5 | 163.42 | 161.96 | 164.14 | 167.83 | 391.62 | 16 |
| `chunk-read-stream-16KiB` | 5 | 164.26 | 162.85 | 164.99 | 167.67 | 389.62 | 16 |
| `chunk-write-stream-64KiB` | 5 | 56.64 | 56.41 | 57.06 | 58.25 | 1129.94 | 64 |
| `chunk-write-fd-64KiB` | 5 | 62.18 | 61.51 | 62.64 | 64.11 | 1029.30 | 64 |
| `chunk-read-stream-64KiB` | 5 | 81.34 | 79.70 | 81.24 | 83.04 | 786.78 | 64 |
| `chunk-write-stream-256KiB` | 5 | 34.19 | 33.40 | 34.20 | 34.89 | 1871.89 | 256 |
| `chunk-write-fd-256KiB` | 5 | 35.55 | 34.25 | 35.34 | 36.70 | 1800.13 | 256 |
| `chunk-read-stream-256KiB` | 5 | 48.35 | 46.71 | 48.21 | 49.22 | 1323.79 | 256 |
| `chunk-write-stream-1024KiB` | 5 | 27.29 | 26.72 | 27.32 | 27.77 | 2345.01 | 1024 |
| `chunk-write-fd-1024KiB` | 5 | 27.98 | 27.41 | 27.83 | 28.01 | 2287.02 | 1024 |
| `chunk-read-stream-1024KiB` | 5 | 34.05 | 33.47 | 34.27 | 35.63 | 1879.53 | 1024 |
| `chunk-write-stream-4096KiB` | 5 | 25.77 | 25.30 | 25.85 | 26.45 | 2483.89 | 4096 |
| `chunk-write-fd-4096KiB` | 5 | 26.09 | 25.34 | 25.98 | 26.73 | 2453.52 | 4096 |
| `chunk-read-stream-4096KiB` | 5 | 32.17 | 31.34 | 32.22 | 32.96 | 1989.31 | 4096 |

## Concurrency sweep — default libuv pool

| Scenario | Runs | Median ms | Min ms | Mean ms | p95 ms | MiB/s (median) | C / pool |
|---|---:|---:|---:|---:|---:|---:|---|
| `batch-write-c1` | 5 | 40.60 | 39.52 | 40.52 | 41.54 | 1576.24 | 1 / 4 |
| `batch-read-c1` | 5 | 53.72 | 52.87 | 53.83 | 54.67 | 1191.45 | 1 / 4 |
| `batch-write-c2` | 5 | 51.77 | 20.57 | 46.97 | 78.02 | 1236.17 | 2 / 4 |
| `batch-read-c2` | 5 | 28.32 | 27.02 | 28.02 | 28.65 | 2259.97 | 2 / 4 |
| `batch-write-c4` | 5 | 14.38 | 14.15 | 14.40 | 14.83 | 4452.17 | 4 / 4 |
| `batch-read-c4` | 5 | 16.39 | 14.77 | 16.14 | 16.67 | 3905.06 | 4 / 4 |
| `batch-write-c8` | 5 | 12.39 | 12.27 | 12.55 | 12.88 | 5163.37 | 8 / 4 |
| `batch-read-c8` | 5 | 13.64 | 13.09 | 13.97 | 15.04 | 4692.08 | 8 / 4 |
| `batch-write-c16` | 5 | 12.95 | 12.74 | 13.17 | 14.04 | 4943.61 | 16 / 4 |
| `batch-read-c16` | 5 | 14.70 | 13.91 | 14.56 | 14.93 | 4354.93 | 16 / 4 |
| `batch-write-c24` | 5 | 14.60 | 14.27 | 14.95 | 16.22 | 4382.36 | 24 / 4 |
| `batch-read-c24` | 5 | 14.42 | 13.76 | 14.43 | 15.30 | 4439.51 | 24 / 4 |

| Scenario | Files/s (median) | Aggregate MiB/s |
|---|---:|---:|
| `batch-write-c1` | 1576 | 1576.24 |
| `batch-read-c1` | 1191 | 1191.45 |
| `batch-write-c2` | 1236 | 1236.17 |
| `batch-read-c2` | 2260 | 2259.97 |
| `batch-write-c4` | 4452 | 4452.17 |
| `batch-read-c4` | 3905 | 3905.06 |
| `batch-write-c8` | 5163 | 5163.37 |
| `batch-read-c8` | 4692 | 4692.08 |
| `batch-write-c16` | 4944 | 4943.61 |
| `batch-read-c16` | 4355 | 4354.93 |
| `batch-write-c24` | 4382 | 4382.36 |
| `batch-read-c24` | 4440 | 4439.51 |

## Concurrency sweep — UV_THREADPOOL_SIZE=24 (child process)

| Scenario | Runs | Median ms | Min ms | Mean ms | p95 ms | MiB/s (median) | C / pool |
|---|---:|---:|---:|---:|---:|---:|---|
| `batch-write-c1-uv24` | 5 | 43.21 | 41.48 | 43.06 | 43.85 | 1481.04 | 1 / 24 |
| `batch-read-c1-uv24` | 5 | 61.29 | 58.78 | 61.10 | 62.27 | 1044.15 | 1 / 24 |
| `batch-write-c2-uv24` | 5 | 23.29 | 22.87 | 23.44 | 24.13 | 2747.96 | 2 / 24 |
| `batch-read-c2-uv24` | 5 | 32.63 | 31.71 | 32.48 | 33.12 | 1961.63 | 2 / 24 |
| `batch-write-c4-uv24` | 5 | 17.91 | 14.55 | 63.43 | 144.63 | 3573.02 | 4 / 24 |
| `batch-read-c4-uv24` | 5 | 17.25 | 16.16 | 17.63 | 18.96 | 3710.58 | 4 / 24 |
| `batch-write-c8-uv24` | 5 | 9.75 | 9.57 | 9.79 | 10.01 | 6562.76 | 8 / 24 |
| `batch-read-c8-uv24` | 5 | 11.98 | 10.87 | 12.00 | 13.63 | 5340.01 | 8 / 24 |
| `batch-write-c16-uv24` | 5 | 9.92 | 9.72 | 9.99 | 10.48 | 6453.56 | 16 / 24 |
| `batch-read-c16-uv24` | 5 | 11.79 | 10.22 | 12.48 | 14.51 | 5426.95 | 16 / 24 |
| `batch-write-c24-uv24` | 5 | 9.71 | 9.37 | 9.75 | 10.05 | 6589.11 | 24 / 24 |
| `batch-read-c24-uv24` | 5 | 11.06 | 9.28 | 10.89 | 12.11 | 5788.19 | 24 / 24 |

| Scenario | Files/s (median) | Aggregate MiB/s |
|---|---:|---:|
| `batch-write-c1-uv24` | 1481 | 1481.04 |
| `batch-read-c1-uv24` | 1044 | 1044.15 |
| `batch-write-c2-uv24` | 2748 | 2747.96 |
| `batch-read-c2-uv24` | 1962 | 1961.63 |
| `batch-write-c4-uv24` | 3573 | 3573.02 |
| `batch-read-c4-uv24` | 3711 | 3710.58 |
| `batch-write-c8-uv24` | 6563 | 6562.76 |
| `batch-read-c8-uv24` | 5340 | 5340.01 |
| `batch-write-c16-uv24` | 6454 | 6453.56 |
| `batch-read-c16-uv24` | 5427 | 5426.95 |
| `batch-write-c24-uv24` | 6589 | 6589.11 |
| `batch-read-c24-uv24` | 5788 | 5788.19 |

## Durability policy (batch of files)

| Scenario | Runs | Median ms | Min ms | Mean ms | p95 ms | MiB/s (median) | Policy |
|---|---:|---:|---:|---:|---:|---:|---|
| `durability-buffered` | 5 | 37.02 | 35.89 | 36.80 | 37.61 | 1728.66 | buffered |
| `durability-fsync-each` | 5 | 204.80 | 200.97 | 206.11 | 212.64 | 312.49 | fsync-per-file |
| `durability-fsync-batch` | 5 | 198.39 | 196.70 | 201.21 | 209.01 | 322.60 | fsync-batch |

## How to read these results

- **Chunk size**: with warm cache, syscall count and per-call overhead
  trade off against buffer memory. Very small chunks (4–16 KiB) usually lose;
  beyond ~256 KiB–1 MiB gains flatten. The exact knee is OS/workload dependent.
- **Concurrency and the libuv pool**: Node file IO runs on libuv's thread
  pool, which defaults to **4 threads**. Parallel `fs` operations beyond 4 can
  queue in-process; the `-uv24` rows re-run the same sweep in a child process
  with `UV_THREADPOOL_SIZE=24` to expose that ceiling.
- These are still **warm-cache** numbers; they show the software/threading
  ceiling, not raw NAND throughput. Cold-cache and io_uring/IOCP experiments
  are separate (experiment 004).
- **Durability**: buffered writes return at page-cache handoff; per-file fsync
  is the safe-but-slow extreme; batch fsync (write all, sync all) separates
  the write phase from the flush phase and can amortize waiting.
