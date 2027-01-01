// Markdown rendering for experiment 001 result JSON.

import { formatBytes, formatMs, formatNumber, throughputMiBps } from './stats.mjs';

function environmentLines(env) {
  const lines = [
    `- Runtime: Node ${env.runtimeVersion} (${env.platform}/${env.arch})`,
    `- OS: ${env.platform} ${env.osRelease}`,
    `- CPU: ${env.cpuModel ?? 'unknown'} — ${env.coresLogical ?? '?'} logical cores`,
    `- Memory: ${formatBytes(env.memoryBytes)}`,
  ];
  if (env.uvThreadpoolSize) lines.push(`- UV_THREADPOOL_SIZE: ${env.uvThreadpoolSize}`);
  return lines;
}

function parameterLines(params) {
  return [
    `- Workload: ${params.sizeMB} MiB per file, pattern \`${params.pattern}\`, seed ${params.seed}`,
    `- Iterations: ${params.iterations} measured (+ ${params.warmup} warm-up)`,
    `- Stream chunk size: ${formatBytes(params.chunkBytes)}`,
    `- Cache state: **warm page cache** unless a scenario note says otherwise`,
  ];
}

export function buildMarkdown(result) {
  const { environment: env, parameters: params, scenarios, skipped } = result;
  const out = [];

  out.push(`# Experiment 001 — Node IO + compression baseline`);
  out.push('');
  out.push(`Generated: ${result.finishedAt}  `);
  out.push(`Schema: \`${result.schema}\``);
  out.push('');
  out.push('## Environment');
  out.push('');
  out.push(...environmentLines(env));
  out.push('');
  out.push('## Parameters');
  out.push('');
  out.push(...parameterLines(params));
  out.push('');

  out.push('## Timing');
  out.push('');
  out.push('| Scenario | Kind | Runs | Median ms | Min ms | Mean ms | p95 ms | Throughput MiB/s (median) |');
  out.push('|---|---|---:|---:|---:|---:|---:|---:|');
  for (const s of scenarios) {
    const st = s.stats;
    const tp = throughputMiBps(s.inputBytes, st?.medianMs);
    out.push(
      `| \`${s.id}\` | ${s.kind} | ${st?.samples ?? 0} | ${formatMs(st?.medianMs)} | ${formatMs(st?.minMs)} | ${formatMs(st?.meanMs)} | ${formatMs(st?.p95Ms)} | ${formatNumber(tp)} |`,
    );
  }
  out.push('');

  out.push('## Size and resources');
  out.push('');
  out.push('| Scenario | Input | Output | Ratio out/in | RSS after (MiB) | Notes |');
  out.push('|---|---:|---:|---:|---:|---|');
  for (const s of scenarios) {
    const ratio =
      s.outputBytes && s.inputBytes ? formatNumber(s.outputBytes / s.inputBytes, 4) : '-';
    const notes = (s.notes ?? []).join('; ') || '';
    out.push(
      `| \`${s.id}\` | ${formatBytes(s.inputBytes)} | ${formatBytes(s.outputBytes)} | ${ratio} | ${formatNumber(s.rssMB, 1)} | ${notes.replace(/\|/g, '\\|')} |`,
    );
  }
  out.push('');

  if (skipped?.length) {
    out.push('## Skipped scenarios');
    out.push('');
    for (const sk of skipped) out.push(`- \`${sk.id}\`: ${sk.reason}`);
    out.push('');
  }

  out.push('## How to read these numbers');
  out.push('');
  out.push('- These are **warm-cache, local-disk, single-stream** measurements; they');
  out.push('  characterize the Node IO/compression stack, not peak device throughput.');
  out.push('- `write-file` / `write-stream` / `write-fd` return once bytes are in the OS');
  out.push('  page cache. `write-file-fsync` additionally forces durability.');
  out.push('- Compression scenarios are end-to-end file → compressed file pipelines');
  out.push('  (read + compress + write); their throughput uses the **input** byte count.');
  out.push('- Synthetic `mixed` data is only moderately compressible; run with');
  out.push('  `--pattern gradient` or `--pattern noise` to bracket the range.');
  out.push('- Re-run on cold cache / other machines and commit the additional result');
  out.push('  files. See `docs/benchmark-methodology.md`.');
  out.push('');

  return out.join('\n');
}
