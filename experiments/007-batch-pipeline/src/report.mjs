// Markdown rendering for experiment 007 result JSON.

import { formatMs, formatNumber, throughputMiBps } from './stats.mjs';

function fmtThreads(value) {
  return value === 'default' ? 'default (all cores)' : String(value);
}

export function buildMarkdown(result) {
  const { environment: env, parameters: params, codecs, scenarios } = result;
  const out = [];

  out.push('# Experiment 007 — batch export pipeline comparison');
  out.push('');
  out.push(`Generated: ${result.finishedAt}  `);
  out.push(`Schema: \`${result.schema}\``);
  out.push('');

  out.push('## Environment');
  out.push('');
  out.push(`- Runtime: Node ${env.runtimeVersion} (${env.platform}/${env.arch}), worker_threads available`);
  out.push(`- CPU: ${env.cpuModel ?? 'unknown'} — ${env.coresLogical ?? '?'} logical cores`);
  out.push(`- Memory: ${(env.memoryBytes / 1024 ** 3).toFixed(1)} GiB`);
  out.push(`- sharp ${env.sharpVersion} / libvips ${env.vipsVersion}`);
  out.push(`- Corpus: ${params.source} — ${params.images} images; iterations per scenario: ${params.iterations}`);
  out.push('- Every job is a full file → decode → encode → file export; output is deleted after each scenario.');
  out.push('');

  out.push('## Results');
  out.push('');

  for (const codec of codecs) {
    const rows = scenarios.filter((s) => s.params?.codec === codec);
    if (rows.length === 0) continue;

    out.push(`### Codec: \`${codec}\``);
    out.push('');
    out.push('| Architecture | Image concurrency | sharp threads | Batch median ms | Images/s | Output MiB/s | Per-image p50 ms | p95 ms | RSS MiB |');
    out.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');

    const order = { serial: 0, 'main-pool': 1, 'worker-pool': 2 };
    rows
      .sort((a, b) => (order[a.group] ?? 9) - (order[b.group] ?? 9) || a.id.localeCompare(b.id))
      .forEach((s) => {
        const imgPerSec =
          s.params?.images && s.stats?.medianMs
            ? s.params.images / (s.stats.medianMs / 1000)
            : null;
        out.push(
          `| ${s.label} | ${s.params?.imageConcurrency ?? '-'} | ${fmtThreads(s.params?.sharpThreads)} | ${formatMs(s.stats?.medianMs)} | ${formatNumber(imgPerSec, 2)} | ${formatNumber(throughputMiBps(s.outputBytes, s.stats?.medianMs))} | ${formatMs(s.latencyStats?.medianMs)} | ${formatMs(s.latencyStats?.p95Ms)} | ${formatNumber(s.rssMB, 0)} |`,
        );
      });
    out.push('');
  }

  out.push('## How to read this');
  out.push('');
  out.push('- **Batch time** is the wall time to export the whole corpus; **images/s** is the');
  out.push('  primary throughput metric. Per-image p50/p95 come from timings reported for each export.');
  out.push('- `serial-mt` exports one image at a time but leaves libvips at its default thread');
  out.push('  count, so a single AVIF encode can already use many cores.');
  out.push('- `main-pool` runs N exports concurrently as async tasks with `sharp.concurrency(1)`');
  out.push('  so parallelism comes from images rather than codec-internal threads.');
  out.push('- `worker-pool` runs the same N-way queue inside N `worker_threads`, each with');
  out.push('  `sharp.concurrency(1)`, testing whether moving orchestration/native work off the main');
  out.push('  thread improves throughput or just adds overhead.');
  out.push('- All numbers are warm-cache and local-disk; output writes are tiny relative to');
  out.push('  codec time for these settings, so this is primarily a **codec scheduling** result.');
  out.push('- Worker RSS includes the whole process (workers share the address-space metric).');
  out.push('');

  return out.join('\n');
}
