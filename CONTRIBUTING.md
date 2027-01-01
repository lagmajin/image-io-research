# Contributing

Thanks for helping make image IO faster and better understood. This is a
research repository: careful measurements and honest write-ups matter more
than polished code.

## Quick start

```bash
git clone https://github.com/lagmajin/image-io-research.git
cd image-io-research
npm run smoke          # runs every available smoke check
```

For experiment 002 you also need its dependency:

```bash
cd experiments/002-sharp-encode
npm install
```

## Ways to contribute

- **Run benchmarks on your machine** and open a PR adding the generated
  `results/*.json` and `*.md` (different OS/disk/CPU data is especially
  valuable). Do not hand-edit generated result files.
- **Add an experiment** — follow
  [`experiments/README.md`](experiments/README.md).
- **Improve harnesses** — better statistics, new metrics, Windows/Linux
  IO probes, result visualization.
- **Improve docs** — corrections, sources, links, translations.
- **Report issues** — weird benchmark behavior, non-reproducible results,
  codec tuning mistakes.

## Benchmark integrity

- Read [`docs/benchmark-methodology.md`](docs/benchmark-methodology.md)
  before changing benchmark code.
- Never commit `--smoke` output as a full result.
- Never commit datasets, `node_modules/`, build output or large binaries.
- If a change makes a technique look worse, keep the data and discuss it.

## Commit messages

This project uses [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(003): add libjpeg-turbo encode scenario
fix(001): await stream finish before stopping timer
docs: clarify warm vs cold cache
chore: update sharp to 0.35.6
```

Common scopes: `001`, `002`, `docs`, `ci`, `data`, `results`, `repo`.

## Pull requests

- Keep PRs focused; one experiment or one concern per PR where possible.
- Include a short summary of what was measured/changed and how to verify.
- For new experiments, include at least one committed result file from a
  real (non-smoke) run, or explain why the PR is scaffold-only.
- By contributing, you agree your contributions are licensed under the
  [MIT License](LICENSE). Benchmark data contributed is likewise provided
  under MIT unless the underlying dataset states otherwise.

## Code style

- JavaScript: ESM `.mjs`, 2-space indent, semicolons, single quotes,
  descriptive names. No runtime dependencies for experiment 001.
- Markdown: one sentence per line is preferred for readable diffs.
- Native code (future): C++20, warnings enabled, same result schema.
