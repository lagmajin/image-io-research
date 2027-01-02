# Experiment 004 — native D / Win32 IO sweep

Generated (local timestamp): 20270102T153016.5201903  
Runtime: native D (dmd 2114) on Windows x86_64  
Payload: 64 MiB per scenario; 5 measured (+ 1 warm-up)  
Backend: synchronous WriteFile/ReadFile, FILE_FLAG_NO_BUFFERING, FlushFileBuffers, IOCP overlapped.

## Chunked buffered writes

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `chunk-write-4KiB` | 5 | 80.55 | 78.14 | 80.22 | 82.38 | 795 | 4 KiB |
| `chunk-write-16KiB` | 5 | 41.02 | 40.88 | 41.24 | 41.84 | 1560 | 16 KiB |
| `chunk-write-64KiB` | 5 | 31.12 | 30.68 | 31.26 | 31.93 | 2057 | 64 KiB |
| `chunk-write-256KiB` | 5 | 28.57 | 27.87 | 28.43 | 28.70 | 2240 | 256 KiB |
| `chunk-write-1024KiB` | 5 | 28.84 | 27.93 | 28.81 | 29.36 | 2219 | 1024 KiB |
| `chunk-write-4096KiB` | 5 | 28.66 | 27.97 | 28.77 | 29.38 | 2233 | 4096 KiB |

## Chunked buffered reads

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `chunk-read-4KiB` | 5 | 46.23 | 41.87 | 45.29 | 46.38 | 1385 | 4 KiB |
| `chunk-read-16KiB` | 5 | 22.38 | 22.15 | 22.48 | 22.75 | 2860 | 16 KiB |
| `chunk-read-64KiB` | 5 | 16.54 | 16.34 | 16.49 | 16.59 | 3869 | 64 KiB |
| `chunk-read-256KiB` | 5 | 15.13 | 14.64 | 15.35 | 16.36 | 4231 | 256 KiB |
| `chunk-read-1024KiB` | 5 | 15.05 | 14.56 | 14.95 | 15.28 | 4252 | 1024 KiB |
| `chunk-read-4096KiB` | 5 | 16.21 | 15.51 | 16.13 | 16.59 | 3948 | 4096 KiB |

## Unbuffered / direct writes (aligned)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `direct-write-4KiB` | 5 | 987.13 | 937.24 | 1049.01 | 1250.97 | 65 | 4 KiB direct |
| `direct-write-64KiB` | 5 | 204.26 | 192.85 | 200.90 | 208.26 | 313 | 64 KiB direct |
| `direct-write-256KiB` | 5 | 149.18 | 145.26 | 150.81 | 159.40 | 429 | 256 KiB direct |
| `direct-write-1024KiB` | 5 | 138.65 | 137.25 | 141.14 | 146.76 | 462 | 1024 KiB direct |

## Unbuffered / direct reads (aligned)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `direct-read-4KiB` | 5 | 1987.96 | 1692.21 | 1952.43 | 2217.99 | 32 | 4 KiB direct |
| `direct-read-64KiB` | 5 | 303.93 | 296.33 | 305.12 | 313.82 | 211 | 64 KiB direct |
| `direct-read-256KiB` | 5 | 189.93 | 189.15 | 192.61 | 200.72 | 337 | 256 KiB direct |
| `direct-read-1024KiB` | 5 | 150.28 | 149.59 | 165.22 | 210.27 | 426 | 1024 KiB direct |

## Durability policy (batch of files)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `durability-buffered` | 5 | 26.44 | 26.29 | 26.61 | 27.00 | 2421 | buffered |
| `durability-fsync-each` | 5 | 190.36 | 187.51 | 191.72 | 198.94 | 336 | fsync each |
| `durability-fsync-batch` | 5 | 197.29 | 192.23 | 199.39 | 206.90 | 324 | fsync batch |

## IOCP overlapped batch writes (buffered)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `iocp-write-c1` | 5 | 14.70 | 14.59 | 16.00 | 19.94 | 4353 | window=1 |
| `iocp-write-c4` | 5 | 15.11 | 14.06 | 14.87 | 15.55 | 4236 | window=4 |
| `iocp-write-c8` | 5 | 14.73 | 14.62 | 14.79 | 14.96 | 4344 | window=8 |
| `iocp-write-c16` | 5 | 14.65 | 14.41 | 14.64 | 14.84 | 4369 | window=16 |

## IOCP overlapped batch reads (buffered)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `iocp-read-c1` | 5 | 14.18 | 13.84 | 14.20 | 14.58 | 4513 | window=1 |
| `iocp-read-c4` | 5 | 14.32 | 13.79 | 14.24 | 14.47 | 4470 | window=4 |
| `iocp-read-c8` | 5 | 14.50 | 14.01 | 14.43 | 14.63 | 4414 | window=8 |
| `iocp-read-c16` | 5 | 14.67 | 14.03 | 14.57 | 15.01 | 4362 | window=16 |

## IOCP overlapped DIRECT writes (aligned, queue depth)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `iocp-direct-write-c1` | 5 | 132.42 | 131.68 | 134.70 | 141.72 | 483 | direct, window=1 |
| `iocp-direct-write-c4` | 5 | 140.68 | 127.22 | 223.29 | 472.94 | 455 | direct, window=4 |
| `iocp-direct-write-c8` | 5 | 143.05 | 127.25 | 142.37 | 152.85 | 447 | direct, window=8 |
| `iocp-direct-write-c16` | 5 | 137.25 | 127.23 | 135.13 | 138.49 | 466 | direct, window=16 |

## IOCP overlapped DIRECT reads (aligned, queue depth)

| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |
|---|---:|---:|---:|---:|---:|---:|---|
| `iocp-direct-read-c1` | 5 | 138.62 | 138.17 | 138.60 | 138.92 | 462 | direct, window=1 |
| `iocp-direct-read-c4` | 5 | 120.69 | 119.91 | 122.01 | 124.80 | 530 | direct, window=4 |
| `iocp-direct-read-c8` | 5 | 119.89 | 119.87 | 119.95 | 120.15 | 534 | direct, window=8 |
| `iocp-direct-read-c16` | 5 | 119.92 | 119.90 | 121.90 | 127.36 | 534 | direct, window=16 |

## Notes

- Warm page cache, local NVMe; these are software-stack numbers, not cold-device limits.
- Direct IO uses page-aligned VirtualAlloc buffers and sector-multiple lengths.
- IOCP scenarios keep one overlapped request per file and slide a window of N in-flight
  requests; OVERLAPPED structs are reset per batch and files rewound to offset 0.
- Compare with Node/libuv results in experiments/005 and the methodology in docs/.

