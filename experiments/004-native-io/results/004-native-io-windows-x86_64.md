# Experiment 004 — native D / Win32 IO sweep

Generated (local timestamp): 20270102T150742.7342395  
Runtime: native D (dmd 2114) on Windows x86_64  
Payload: 64 MiB per scenario; 5 measured (+ 1 warm-up)  
Backend: synchronous WriteFile/ReadFile, FILE_FLAG_NO_BUFFERING, FlushFileBuffers, IOCP overlapped.

## Chunked buffered writes

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `chunk-write-4KiB` | 5 | 83.72 | 78.49 | 89.10 | 111.09 | 764 | 4 KiB |
| `chunk-write-16KiB` | 5 | 40.56 | 39.64 | 40.69 | 42.12 | 1578 | 16 KiB |
| `chunk-write-64KiB` | 5 | 30.23 | 29.51 | 30.17 | 30.51 | 2117 | 64 KiB |
| `chunk-write-256KiB` | 5 | 27.41 | 27.10 | 27.78 | 29.02 | 2335 | 256 KiB |
| `chunk-write-1024KiB` | 5 | 28.14 | 27.20 | 27.94 | 28.50 | 2274 | 1024 KiB |
| `chunk-write-4096KiB` | 5 | 27.88 | 27.66 | 28.24 | 29.36 | 2296 | 4096 KiB |

## Chunked buffered reads

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `chunk-read-4KiB` | 5 | 45.97 | 41.42 | 44.79 | 46.27 | 1392 | 4 KiB |
| `chunk-read-16KiB` | 5 | 22.84 | 22.10 | 22.72 | 22.94 | 2801 | 16 KiB |
| `chunk-read-64KiB` | 5 | 16.29 | 16.04 | 16.32 | 16.57 | 3929 | 64 KiB |
| `chunk-read-256KiB` | 5 | 15.03 | 14.79 | 14.99 | 15.11 | 4257 | 256 KiB |
| `chunk-read-1024KiB` | 5 | 15.03 | 14.91 | 15.01 | 15.13 | 4257 | 1024 KiB |
| `chunk-read-4096KiB` | 5 | 16.52 | 15.66 | 16.42 | 17.02 | 3875 | 4096 KiB |

## Unbuffered / direct writes (aligned)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `direct-write-4KiB` | 5 | 983.28 | 943.81 | 985.68 | 1016.86 | 65 | 4 KiB direct |
| `direct-write-64KiB` | 5 | 190.32 | 186.02 | 191.70 | 198.73 | 336 | 64 KiB direct |
| `direct-write-256KiB` | 5 | 149.14 | 147.81 | 153.57 | 161.42 | 429 | 256 KiB direct |
| `direct-write-1024KiB` | 5 | 139.81 | 137.17 | 140.71 | 147.44 | 458 | 1024 KiB direct |

## Unbuffered / direct reads (aligned)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `direct-read-4KiB` | 5 | 1685.93 | 1679.22 | 1721.53 | 1816.20 | 38 | 4 KiB direct |
| `direct-read-64KiB` | 5 | 345.42 | 344.77 | 348.99 | 359.78 | 185 | 64 KiB direct |
| `direct-read-256KiB` | 5 | 196.05 | 194.27 | 212.05 | 261.19 | 326 | 256 KiB direct |
| `direct-read-1024KiB` | 5 | 149.32 | 149.00 | 152.15 | 160.99 | 429 | 1024 KiB direct |

## Durability policy (batch of files)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `durability-buffered` | 5 | 27.47 | 26.99 | 27.49 | 28.06 | 2330 | buffered |
| `durability-fsync-each` | 5 | 190.16 | 186.51 | 192.63 | 199.28 | 337 | fsync each |
| `durability-fsync-batch` | 5 | 196.64 | 194.45 | 199.74 | 207.90 | 325 | fsync batch |

## IOCP overlapped batch writes

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `iocp-write-c1` | 5 | 15.27 | 14.93 | 16.68 | 21.27 | 4191 | window=1 |
| `iocp-write-c4` | 5 | 15.16 | 15.02 | 15.17 | 15.32 | 4222 | window=4 |
| `iocp-write-c8` | 5 | 15.11 | 14.79 | 15.09 | 15.23 | 4235 | window=8 |
| `iocp-write-c16` | 5 | 15.04 | 14.52 | 14.95 | 15.17 | 4255 | window=16 |

## IOCP overlapped batch reads

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `iocp-read-c1` | 5 | 14.85 | 14.35 | 14.77 | 15.08 | 4311 | window=1 |
| `iocp-read-c4` | 5 | 14.58 | 14.44 | 14.85 | 15.74 | 4390 | window=4 |
| `iocp-read-c8` | 5 | 14.66 | 14.56 | 14.64 | 14.72 | 4367 | window=8 |
| `iocp-read-c16` | 5 | 14.62 | 14.40 | 14.57 | 14.67 | 4377 | window=16 |

## Notes

- Warm page cache, local NVMe; these are software-stack numbers, not cold-device limits.
- Direct IO uses page-aligned VirtualAlloc buffers and sector-multiple lengths.
- IOCP scenarios keep one overlapped request per file and slide a window of N in-flight
  requests; OVERLAPPED structs are reset per batch and files rewound to offset 0.
- Compare with Node/libuv results in experiments/005 and the methodology in docs/.

