# Eighth-round findings — stage overlap with encode=4 for JPEG q75 (007 v2)

Date: 2027-01-02
Machine: Windows 11, i7-13700KF (16 P/E cores, 24 logical), 32 GiB, NVMe,
Node v24.14.0, sharp 0.35.6 / libvips 8.18.8.
Workload: Kodak 24 images (768×512 / 512×768), warm cache, 7 full-corpus
batches per scenario, medians reported. Codec setting: **JPEG q75**, codec
threads at the library default (24), fixed before the first sharp call.

Result: [`../../experiments/007-batch-pipeline/results/007-batch-pipeline-overlap-win32-x64.md`](../../experiments/007-batch-pipeline/results/007-batch-pipeline-overlap-win32-x64.md)

Code: `experiments/007-batch-pipeline/src/stage-pipeline.mjs` (new),
`src/bench-overlap.mjs` (new). The v1 result files did not change.

All numbers below come from **one run** on 2027-01-02
(08:07:43Z → 08:07:44Z). The earlier AVIF rows in this doc come from a
separate run (see sections 4–5). Do not compare numbers across the two runs.

## 1. What was compared

| ID | Pipeline |
|---|---|
| `current` | 4 images in flight: 4 async `sharp(path).jpeg().toFile()` calls on the main thread. |
| `overlap` | 4 stages that run at the same time: read (`readFile`) → decode (`sharp().raw()`) → encode (`sharp(raw).jpeg().toBuffer()`) → write (`writeFile`). 1 read worker, 1 decode worker, **4 encode workers**, 1 write worker, and a bounded queue of 4 between stages. |

Both run in the same process, `current` first and `overlap` second. Each
scenario starts with a warm-up of one full batch (same 24 images, same
workers), then 7 measured batches. The baseline and the overlap row used the
same codec thread count. The output size was the same (1 585 412 bytes per
batch).

## 2. Result (JPEG q75)

| Architecture | Batch median ms | Batch runs ms | Images/s | Per-image p50 ms | p95 ms | RSS MiB |
|---|---:|---|---:|---:|---:|---:|
| `current` (4 images in flight) | **85.5** | 71, 78, 79, 85, 86, 86, 87 | **280.7** | 13.5 | 15.5 | 155 |
| `overlap` (encode=4, queue 4) | 138.2 | 135, 135, 138, 138, 140, 140, 142 | 173.6 | 36.6 | 40.4 | 158 |

- **The stage pipeline is 62 % slower than the current setup for JPEG**
  (138 vs 86 ms). It is not close: every run of `overlap` is slower than
  every run of `current`, and the spreads are small.
- **Per-image latency is about 2.7× worse** (p50 36.6 vs 13.5 ms).
- **The output size is the same**, so the extra time is not codec work.
- RSS is the same (155 vs 158 MiB). At this speed the queues hold only a few
  small buffers at a time.

## 3. Why: the read and decode stages are serial

Per-stage time per job, from the same run (168 samples = 24 images × 7
batches):

| Stage | Workers | p50 ms | p95 ms | Mean ms | 24 × mean ms (if one worker) |
|---|---:|---:|---:|---:|---:|
| read | 1 | 0.72 | 1.08 | 0.89 | 21 |
| decode | 1 | 5.40 | 6.56 | 5.47 | 131 |
| encode | 4 | 2.89 | 3.97 | 3.05 | 18 (4 workers: ~73 if fully busy) |
| write | 1 | 0.31 | 0.58 | 0.41 | 10 |

- **Decode is the slowest stage for JPEG: 5.5 ms per image.** Its mean is
  steady (p50 5.4, p95 6.6), so the single decode worker is busy for the
  whole batch. 24 images × 5.47 ms = 131 ms by itself. The `overlap` batch
  time is 138 ms, so the decoder sets the pace.
- **Encode is faster than decode** (3.0 ms per image). 4 encode workers are
  idle most of the time; they wait for the one decoder.
- The random-access file reads and the small writes are short (about 0.9 and
  0.4 ms per image), and they hide behind the decoder.
- The current setup runs decode and encode together for 4 images at a time,
  so 4 decodes run at the same time. The stage pipeline with `decode=1`
  allows only one decode at a time.

**The stage pipeline helps only when the slow stage is the one that already
has enough workers.** For AVIF that was the encoder, and `encode=4` removed
the loss. For JPEG the slow stage is decode, and it still has only 1 worker.

## 4. AVIF q55 effort 4, encode=4 (comparison run, 08:02:43Z)

From the day's earlier run with the same stage settings (`encode=4`, queue 4,
7 batches). Row values are from that run only.

| Architecture | Batch median ms | Images/s | Per-image p50 ms | p95 ms | RSS MiB |
|---|---:|---:|---:|---:|---:|
| `current` (4 images in flight) | 1746.0 | 13.75 | 286 | 396 | 139 |
| `overlap` (encode=4, queue 4) | 1706.6 | 14.06 | 526 | 820 | 238 |

- The two are the same within noise (the runs overlap). Per-image latency
  p95 is about 2× worse and RSS is 1.7× higher.
- With `encode=1` (one encoder) the same pipeline was 58 % slower (2652 vs
  1676 ms). The loss came from the single encode worker, not from the stages.

## 5. Conclusion

- **Do not use the stage pipeline on this workload, for AVIF or for JPEG.**
  For AVIF it is within noise of the current 4-images-in-flight setup and
  costs more latency and memory. For JPEG it is 62 % slower.
- The reason differs by codec:
  - AVIF: the encoder is the slow stage. With 4 encode workers, the gain is
    at most the read/decode/write time (~8 %), which is inside noise.
  - JPEG: decode is the slow stage, and `decode=1` allows only one decode at
    a time.
- **Rule:** keep the current setup (4 async `toFile` exports, default codec
  threads). A stage pipeline would need a worker count per stage that
  matches the slow stage for each codec. Even then, the overlap can only
  save the time of the faster stages, which is small.

## 6. Caveats

- 24 small images, warm cache, one CPU, 7 batches per scenario. `current`
  was run first and `overlap` second in the same process; no other load was
  on the machine.
- The JPEG batch is short (86–138 ms for 24 images). The 7 `current` runs
  spread from 71 to 87 ms; the `overlap` runs spread from 135 to 142 ms. The
  gap (62 %) is much larger than either spread.
- `overlap` uses raw pixel buffers between decode and encode. The `toFile`
  path of `current` keeps pixels inside libvips, so the two pipelines do
  different work in memory.
- Per-stage p50/p95 includes the work of the stage only, not the queue wait.
- The AVIF rows (sections 4–5) are from a different run; compare them only
  with their own `current` row.
- JPEG with more decode workers (for example `decode=4`) was not tested.

## 7. Code notes (007 v2)

- `src/stage-pipeline.mjs`: `runStagePipeline(jobs, setting, { read, decode,
  encode, write, queue })`. Each stage takes jobs from one shared counter in
  index order; items go through FIFO bounded queues (`BoundedQueue`). A
  worker waits when its output queue is full.
- `src/bench-overlap.mjs`: new benchmark, new result file
  `results/007-batch-pipeline-overlap-<platform>-<arch>.{json,md}`. Flags:
  `--stages`, `--queue`, `--codecs`, `--iterations`, `--threads`, `--smoke`,
  `--no-save`.
- `src/report.mjs`: adds a "Stage overlap vs current pipeline" section with
  the per-stage time per job.
- The v1 benchmark, the grid benchmark, and their result files are unchanged.

## 8. Reproduce

```bash
cd experiments/007-batch-pipeline
node src/bench-overlap.mjs --source kodak --iterations 7 --codecs jpeg-q75 \
  --stages read=1,decode=1,encode=4,write=1 --queue 4
# AVIF rows from section 4:
node src/bench-overlap.mjs --source kodak --iterations 7 --codecs avif-q55-e4 \
  --stages read=1,decode=1,encode=4,write=1 --queue 4
```
