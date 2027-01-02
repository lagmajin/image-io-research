# Experiments

Each experiment is a self-contained directory named `NNN-kebab-case-title`.
The number is permanent and matches the matrix in
[`../docs/research-plan.md`](../docs/research-plan.md).

## Index

| ID | Directory | Question | Stack |
|----|-----------|----------|-------|
| 001 | [`001-node-io-baseline/`](001-node-io-baseline/) | How do basic file IO and byte-stream compression strategies compare? | Node `fs`/`zlib`, zero dependencies |
| 002 | [`002-sharp-encode/`](002-sharp-encode/) | What do decode → encode → write look like with sharp/libvips? | Node + sharp |
| 003 | [`003-native-codec/`](003-native-codec/) | Pure-D codec shootout on Kodak (quality sweep, PNG/QOI, PSNR) vs the Node results | D + gamut (no C++) |
| 004 | [`004-native-io/`](004-native-io/) | Native Win32 chunk/direct IO, fsync and IOCP overlapped concurrency in D | D + Win32/IOCP |
| 005 | [`005-io-sweep/`](005-io-sweep/) | How do chunk size, concurrency, the libuv thread pool and fsync policy change IO throughput? | Node `fs` + child process |
| 006 | [`006-corpus-codec/`](006-corpus-codec/) | On 24 real photos, what is the size/time/PSNR frontier for JPEG/WebP/AVIF/PNG? | Node + sharp + Kodak corpus |
| 007 | [`007-batch-pipeline/`](007-batch-pipeline/) | Which batch export architecture wins: serial codec threading, main-thread pool, or worker pool? | Node `worker_threads` + sharp + Kodak |

## Anatomy of an experiment

```
NNN-name/
├── README.md            # question, setup, usage, interpretation, caveats
├── package.json         # if JS; scripts must include "bench" and "smoke"
├── src/
│   └── bench.mjs        # runnable benchmark (or native sources)
├── results/
│   ├── NNN-name-<platform>-<arch>.json   # full machine-readable result
│   └── NNN-name-<platform>-<arch>.md     # generated summary table
└── (optional) CMakeLists.txt, Cargo.toml, ...
```

Runtime scratch files must **not** live in the experiment directory. Use the
shared, git-ignored `data/runtime/NNN-name/` directory at the repository root.

## Adding a new experiment

1. Pick the next free ID from the research plan matrix; update the matrix
   status to 🚧.
2. Copy the structure of `001-node-io-baseline` (JS) as a starting point,
   or create the native equivalent.
3. Write the README first: state the **question**, the **hypothesis**, the
   workload, and how to run it.
4. Emit results in the shared schema
   (`image-io-research/bench-result/v1`, see
   [`../docs/benchmark-methodology.md`](../docs/benchmark-methodology.md#5-result-json-schema-v1)).
5. Support `--smoke` (seconds, tiny data, `--no-save` in CI) and `--no-save`.
6. Run the smoke check locally, then run a real benchmark and commit the
   generated `results/` files.
7. Add a row to the index table above and to the root README experiment
   table.
8. Open a PR (or commit directly to `main` for the initial research phase)
   using a Conventional Commit message, e.g.
   `feat(003): add native libjpeg-turbo encode benchmark`.

## Naming and numbering rules

- IDs are three digits, zero-padded: `001`, `002`, … `010`.
- Directory names: `NNN-kebab-case` ASCII only.
- Result files: `<experiment-slug>-<platform>-<arch>.{json,md}`. Add a
  machine label if the same platform/arch is measured on multiple machines
  (e.g. `001-node-io-baseline-win32-x64-i713700k.json`).
- Never reuse an ID. Abandoned experiments keep their directory and get a
  status note in the README and matrix.

## Cross-language result comparability

Native experiments should emit the same JSON schema and scenario IDs where
the operation is equivalent (e.g. `write-file`, `gzip-level-6`), so results
can be diffed across runtimes. Include the native library versions in
`environment.libraries`.
