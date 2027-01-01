# Benchmark methodology

A benchmark is a measurement of a *specific system under specific
conditions*. The goal of this repository is not one universal number, but
**reproducible comparisons with all conditions recorded**.

## 1. Principles

1. **Correctness first.** Every benchmark must verify its output exists and
   has the expected size/hash where applicable. A fast benchmark that writes
   corrupt or no data is worthless.
2. **Same workload, same data.** All strategies in one comparison run use
   byte-identical input. Synthetic data uses a fixed PRNG seed.
3. **Warm-up is not measurement.** At least one untimed warm-up iteration
   when the strategy has caches/JIT/encoder initialization.
4. **Report distributions, not single shots.** Default: 5 measured
   iterations (experiments may override). Report median, min, mean and
   p95/max. The **median** is the primary comparison number; the **min**
   approximates the least-interfered run. Extremely slow scenarios (e.g.
   brotli quality 11) may declare a smaller per-scenario iteration count;
   the effective count is recorded in the scenario result and noted in the
   report.
5. **One variable at a time.** When comparing chunk sizes, keep buffer
   content, file size, machine load and code path identical.
6. **Label cache state.**
   - *Warm page cache*: input was read/written recently; measures software
     stack + memory bandwidth. This is the default for scripted runs.
   - *Cold cache*: input evicted from page cache before each run; measures
     device + driver. On Linux use `vmtouch -e`,
     `echo 1 > /proc/sys/vm/drop_caches` (root), or `io_uring`/`O_DIRECT`.
     On Windows, clearing the standby list requires tools such as RAMMap or
     a custom `NtSetSystemInformation` helper and administrator rights; if
     not done, say "warm" explicitly.
7. **Durability is separate from write return.** `writeFile`/stream finish
   means bytes reached the OS page cache, not the platter/flash. fsync
   variants are measured separately and labeled.
8. **No network noise.** Benchmark data and scratch directories must be
   local. Do not run benchmarks over network shares unless that is the
   experiment.
9. **Record versions.** Node version, OS version, library versions (sharp
   and libvips versions are embedded automatically), CPU, RAM, disk model.
10. **Do not tune the machine dishonestly.** It is fine to use a high
    performance power plan and close heavy applications; record it. Do not
    disable security software globally; at most exclude the dedicated
    benchmark scratch directory, and record that.

## 2. Standard run procedure

Each experiment's `bench.mjs` follows this shape:

1. Parse CLI flags (`--smoke`, `--iterations`, `--size-mb`, `--out`,
   `--no-save`, experiment-specific flags).
2. Collect environment metadata (Node, platform, arch, CPUs, memory,
   versions of native libraries where available).
3. Prepare the workload **untimed** (generate buffers/files, warm up
   encoders).
4. For each scenario:
   - run warm-up(s) if needed,
   - run N timed iterations, recreating/cleaning outputs between iterations,
   - verify output (size or hash) outside the timed region where possible,
   - collect per-run samples, RSS after the scenario.
5. Compute statistics.
6. Write `<experiment>/results/<exp-id>-<platform>-<arch>.json` and `.md`
   unless `--no-save`; print the Markdown table to stdout.

`--smoke` must:

- use tiny data (a few megabytes / sub-megapixel images),
- use 1 iteration,
- finish in well under a minute on a normal machine,
- exit non-zero if any scenario throws or produces invalid output.

CI runs smoke mode only. Full numbers are produced manually and committed.

## 3. Timing rules

- Use `performance.now()` (monotonic, sub-millisecond) around the awaited
  completion of the operation, including stream `finish` / pipeline
  resolution.
- For staged scenarios (encode vs write), record stage timings separately
  **and** a total; do not sum independently measured medians and call it the
  total — measure the total end-to-end as its own sample.
- Do not include dataset generation, result serialization or console output
  in timed regions.
- GC: do not force GC by default (it is not available without
  `--expose-gc`). Avoid allocation inside timed loops where possible; reuse
  buffers. If a scenario inherently allocates (encoding), that allocation is
  part of the measured cost.
- Concurrency defaults are recorded (e.g. sharp/libvips thread count,
  `UV_THREADPOOL_SIZE`).

## 4. Metrics and units

- Time: milliseconds with 2 decimals in tables; raw samples in JSON.
- Throughput: **MiB/s** (`1024 * 1024` bytes) for byte streams;
  **MPix/s** for pixel codecs; **images/s** for batch experiments.
- Size: bytes in JSON; KiB/MiB in tables.
- Ratio: `outputBytes / inputBytes` (lower is better); also report
  "compression factor" as `inputBytes / outputBytes` when useful.
- RSS: `process.memoryUsage().rss` sampled after the scenario; label as
  process-level, not per-operation.
- CPU: when available, `process.resourceUsage()` user/system deltas.

## 5. Result JSON schema (v1)

```jsonc
{
  "schema": "image-io-research/bench-result/v1",
  "experiment": "001-node-io-baseline",
  "experimentVersion": "0.1.0",
  "startedAt": "2027-01-01T12:00:00.000Z",
  "finishedAt": "2027-01-01T12:05:00.000Z",
  "environment": {
    "runtime": "node",
    "runtimeVersion": "v24.14.0",
    "platform": "win32",
    "arch": "x64",
    "osRelease": "10.0.26100",
    "cpuModel": "13th Gen Intel(R) Core(TM) i7-13700KF",
    "coresPhysical": 16,
    "coresLogical": 24,
    "memoryBytes": 34200420352,
    "libraries": { "sharp": "0.35.6", "vips": "..." }
  },
  "parameters": { "sizeMB": 64, "iterations": 5, "pattern": "mixed" },
  "scenarios": [
    {
      "id": "write-file",
      "label": "fs.writeFile (whole buffer)",
      "kind": "write",
      "runs": [ { "ms": 42.1, "bytes": 67108864, "outBytes": 67108864 } ],
      "stats": {
        "medianMs": 42.1, "minMs": 40.2, "meanMs": 43.0,
        "maxMs": 47.8, "p95Ms": 47.8,
        "throughputMiBpsMedian": 1520.2
      },
      "outputBytes": 67108864,
      "ratio": 1.0,
      "rssMB": 182.4,
      "notes": ["warm page cache", "buffered write; not fsynced"]
    }
  ]
}
```

The schema is versioned. Breaking changes bump the schema string and are
documented in `results/` consumers.

## 6. Comparing codecs fairly

- Use the **same decoded pixels** for every encoder in a comparison.
- Prefer **matched quality** (target SSIM/PSNR or visual equivalence) over
  matched quality-factor; until metric-based matching exists (experiment
  006), report both the encoder settings and the resulting size, and avoid
  declaring a winner from q-values alone.
- Report encode time **and** decode time **and** output size; a format that
  encodes slowly but decodes quickly may still win for distribution.
- Include metadata handling and chroma subsampling in settings.
- Run each encoder at several effort levels; a single preset is a point, not
  a frontier.

## 7. Reporting a result in docs

When adding a findings note:

1. Link the committed JSON/MD result file.
2. State the machine and cache state in one line.
3. Show the small table that supports the claim.
4. State what is **not** proven (e.g. "warm cache only; NVMe; one CPU").
5. Never copy numbers without the conditions.

## 8. Anti-patterns to avoid

- Benchmarking `fs.writeFile` to `/dev/null`-equivalent streams and calling
  it disk IO.
- Timing only the first run (JIT, lazy loading, page faults included).
- Comparing different image content across formats.
- Running benchmarks while indexing, updates or builds run in the
  background without noting it.
- Committing result JSON from `--smoke` runs as if it were a full result
  (smoke files are written only if explicitly saved; CI uses `--no-save`).
- Deleting or overwriting old result files from other machines — filenames
  include platform/arch; add a machine label if you run multiple machines of
  the same platform.
