# Data directory

This directory holds **datasets and runtime scratch files** for experiments.
Everything here is git-ignored by default except this README and `.gitkeep`.

## Layout

```
data/
├── README.md            # this file (tracked)
├── generated/           # synthetic datasets produced by generators (ignored)
│   └── <experiment-id>/
├── corpus/              # downloaded / copied real image corpora (ignored)
│   └── <source-name>/
└── runtime/             # per-run scratch/output files (ignored)
    └── <experiment-id>/
```

## Policy

- **No large binaries in git.** Test images, corpora, encoded outputs and
  scratch files are never committed.
- **Synthetic data is preferred for baseline benchmarks.** Generators use
  fixed seeds so every machine creates byte-identical inputs.
- **Real corpora need provenance.** When an experiment uses real images,
  record in its README:
  - source URL or collection name,
  - license,
  - download/checksum instructions,
  - file list and SHA-256 hashes (a manifest can be committed; the images
    themselves cannot).
- **Small license-clean sample images** may be force-added with
  `git add -f` if they are needed for CI and are small (roughly < 1 MiB
  total); document their origin and license in `data/corpus/SOURCES.md`.
- Do not place private, confidential or NDA images here. Use a path outside
  the repository for those.

## Generating data

Experiments generate their own synthetic workloads on demand (untimed setup
phase). Shared generators may later live under `scripts/generators/` and
write into `data/generated/`.
