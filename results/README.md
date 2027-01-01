# Cross-experiment results

Per-experiment result summaries live next to their benchmark code in
`experiments/NNN-*/results/` and **are** committed (JSON + generated
Markdown).

This top-level `results/` directory is reserved for cross-experiment
synthesis:

- comparison reports spanning multiple experiments,
- exported CSV/Parquet aggregates,
- charts used in docs or releases.

Raw captures (`results/raw/`, traces, profiles) are git-ignored because they
are large and machine-specific; keep them locally or attach them to a GitHub
Release.

When writing a synthesis report:

1. Link every source result JSON/MD file.
2. Restate environment and cache conditions.
3. Separate measured facts from interpretation.
4. Date the report and note which experiment versions it covers.
