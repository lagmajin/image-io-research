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
    const rows = scenarios.filter((s) => s.params?.codec === codec && s.group !== 'current' && s.group !== 'overlap');
    if (rows.length === 0) continue;

    const baseRows = rows.filter((s) => s.group !== 'grid');
    if (baseRows.length > 0) {
      out.push(`### Codec: \`${codec}\``);
      out.push('');
      out.push('| Architecture | Image concurrency | sharp threads | Batch median ms | Images/s | Output MiB/s | Per-image p50 ms | p95 ms | RSS MiB |');
      out.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
      const order = { serial: 0, 'main-pool': 1, 'worker-pool': 2 };
      baseRows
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
  }

  const overlapRows = scenarios.filter((s) => s.group === 'current' || s.group === 'overlap');
  if (overlapRows.length > 0) {
    out.push('## Stage overlap vs current pipeline');
    out.push('');
    out.push('| Codec | Architecture | Workers / concurrency | Queue | Batch median ms | Images/s | Per-image p50 ms | p95 ms | RSS MiB |');
    out.push('|---|---|---|---:|---:|---:|---:|---:|---:|');
    for (const codec of result.codecs ?? [...new Set(overlapRows.map((s) => s.params.codec))]) {
      const rows = overlapRows
        .filter((s) => s.params.codec === codec)
        .sort((a, b) => (a.group === 'current' ? 0 : 1) - (b.group === 'current' ? 0 : 1));
      for (const s of rows) {
        const workers = s.params.stages
          ? Object.entries(s.params.stages).map(([k, v]) => `${k}=${v}`).join(', ')
          : `images in flight=${s.params.imageConcurrency}`;
        const imgPerSec = s.params?.images && s.stats?.medianMs ? s.params.images / (s.stats.medianMs / 1000) : null;
        out.push(
          `| ${codec} | ${s.group} | ${workers} | ${s.params.queue ?? '-'} | ${formatMs(s.stats?.medianMs)} | ${formatNumber(imgPerSec, 2)} | ${formatMs(s.latencyStats?.medianMs)} | ${formatMs(s.latencyStats?.p95Ms)} | ${formatNumber(s.rssMB, 0)} |`,
        );
      }
    }
    out.push('');
    out.push('`current` is the v2 4-images-in-flight setup (async sharp toFile on the main thread, codec threads at the default).');
    out.push('`overlap` is the stage pipeline: read → decode → encode → write, with bounded queues and one worker pool per stage.');
    out.push('For `overlap` rows the per-image latency runs from when the read stage starts a job to when the write stage finishes it.');
    out.push('');
    const withStages = overlapRows.filter((s) => s.stageStats);
    if (withStages.length > 0) {
      out.push('Per-stage time per job (one sample per job per measured batch):');
      out.push('');
      out.push('| Codec | Stage | Jobs | p50 ms | p95 ms | Mean ms |');
      out.push('|---|---|---:|---:|---:|---:|');
      for (const s of withStages) {
        for (const [stage, st] of Object.entries(s.stageStats)) {
          out.push(`| ${s.params.codec} | ${stage} | ${st.samples} | ${formatMs(st.medianMs)} | ${formatMs(st.p95Ms)} | ${formatMs(st.meanMs)} |`);
        }
      }
      out.push('');
    }
  }

  const gridRows = scenarios.filter((s) => s.group === 'grid');
  if (gridRows.length > 0) {
    out.push('### Joint grid: image concurrency × codec threads');
    out.push('');
    out.push('| Codec | Images in flight | Codec threads | Batch median ms | Images/s | Per-image p50 ms | p95 ms | RSS MiB |');
    out.push('|---|---:|---:|---:|---:|---:|---:|---:|');
    gridRows
      .sort((a, b) => a.params.codec.localeCompare(b.params.codec) || a.params.imageConcurrency - b.params.imageConcurrency || String(a.params.sharpThreads).localeCompare(String(b.params.sharpThreads)))
      .forEach((s) => {
        out.push(`| ${s.params.codec} | ${s.params.imageConcurrency} | ${fmtThreads(s.params.sharpThreads)} | ${formatMs(s.stats?.medianMs)} | ${formatNumber(s.params.images / (s.stats.medianMs / 1000), 2)} | ${formatMs(s.latencyStats?.medianMs)} | ${formatMs(s.latencyStats?.p95Ms)} | ${formatNumber(s.rssMB, 0)} |`);
      });
    out.push('');
    out.push('Every grid row is a main-thread async pool of N exports. Codec threads are fixed with `sharp.concurrency(threads)` before the first sharp call (0 = libvips default).');
    if (Array.isArray(result.runGroups) && result.runGroups.length > 1) {
      out.push('');
      out.push('One thread count cannot change inside a process, so each thread count is one process run right after the other:');
      out.push('');
      for (const g of result.runGroups) {
        out.push(`- \`--threads ${g.processFixedThreads}\`: ${g.startedAt} → ${g.finishedAt} (${g.scenarioIds.join(', ')})`);
      }
    }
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
