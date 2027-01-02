# 004 — Native D / Win32 IO sweep (IOCP, direct IO, fsync)

**Question.** Without C++, what do native Win32 IO primitives in D reveal about
chunk size, unbuffered/direct IO, durability and overlapped IOCP concurrency —
the same questions as [005](../005-io-sweep/), but below the Node/libuv layer?

The benchmark is written in **D only** and calls the OS through druntime's
`core.sys.windows` bindings (`CreateFileW`, `ReadFile`/`WriteFile`,
`VirtualAlloc`, `FlushFileBuffers`, `CreateIoCompletionPort`,
`GetQueuedCompletionStatus`). It is **Windows-specific** (the IOCP and
`FILE_FLAG_NO_BUFFERING` paths are the point); the Node experiments remain the
cross-platform lane.

## Groups

| Group | What it does |
|---|---|
| `chunk-write` / `chunk-read` | Synchronous buffered `WriteFile`/`ReadFile` across 4 KiB–4 MiB chunks |
| `direct-write` / `direct-read` | `FILE_FLAG_NO_BUFFERING` with page-aligned `VirtualAlloc` buffers and sector-multiple lengths |
| `durability` | Buffered batch vs `FlushFileBuffers` per file vs flush-all-after-write |
| `iocp-write` / `iocp-read` | Buffered overlapped IO bound to an IO completion port, one request per file, sliding window of 1/4/8/16 in-flight requests |
| `iocp-direct-write` / `iocp-direct-read` | Same IOCP sweep with `FILE_FLAG_NO_BUFFERING` + page-aligned buffers, i.e. true device queue depth at 1 MiB per file |

Default workload: 64 MiB per scenario, 5 measured iterations (+1 warm-up),
64 × 1 MiB batch files for IOCP, 32 × 2 MiB files for durability. Smoke mode
shrinks this to 4 MiB / 8 files / 1 iteration and disables saving.

## Build and run

```powershell
cd experiments/004-native-io
dub build --build=release

.\build\exp-004-native-io.exe            # full run (writes results/)
.\build\exp-004-native-io.exe --smoke    # fast correctness check, no result files
```

Flags: `--smoke`, `--no-save`, `--total-mb N`, `--iterations N`,
`--file-count N`, `--dur-files N`, `--out-dir DIR`, `--results DIR`.

Scratch files go to `data/runtime/004-native-io/` (git-ignored); result JSON/MD
go to this experiment's `results/`.

## Output

```
results/004-native-io-windows-x86_64.json
results/004-native-io-windows-x86_64.md
```

The JSON uses the same `scenarios[]` schema as 001/005 and passes the shared
`scripts/validate-results.mjs` checks.

## First result highlights (this machine, warm cache unless direct)

- Buffered chunk IO plateaus around ~2.3 GB/s write and ~4.2 GB/s read after
  64–256 KiB chunks; naive 4 KiB writes are ~764 MiB/s.
- **Direct IO is latency/queue-depth bound**: synchronous 4 KiB direct writes
  ~65 MiB/s and reads ~38 MiB/s; 1 MiB blocks reach ~430 MiB/s (near the SATA
  SSD's real range).
- Per-file fsync and batched fsync are essentially equal (~330 MiB/s) because
  each handle still issues its own flush.
- Warm-cache buffered IOCP batches are fast (~4.2–4.5 GB/s) but do **not**
  scale with window size 1→16: the workload is page-cache bound.
- The **direct IOCP v2** sweep (1 MiB requests) shows reads scaling ~15 % from
  window 1→4 (462→534 MiB/s) then plateauing, while writes sit at the device
  ceiling (~460–480 MiB/s) already at QD1. The dramatic small-block queue-depth
  case (4–64 KiB × many files) is deferred to experiment 008; NVMe should show
  a larger effect.

See [`../../docs/findings/2027-01-02-native-d-codec-io.md`](../../docs/findings/2027-01-02-native-d-codec-io.md).
