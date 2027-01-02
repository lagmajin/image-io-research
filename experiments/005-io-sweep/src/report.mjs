// Markdown rendering for experiment 005 result JSON.

import { formatMs, formatNumber, throughputMiBps } from './stats.mjs';

function envLines(env) {
  return [
    `- Runtime: Node ${env.runtimeVersion} (${env.platform}/${env.arch})`,
    `- CPU: ${env.cpuModel ?? 'unknown'} — ${env.coresLogical ?? '?'} logical cores`,
    `- Memory: ${(env.memoryBytes / 1024 ** 3).toFixed(1)} GiB`,
    `- libuv file-IO thread pool: **${env.uvThreadpoolSize}** (${env.uvThreadpoolSource})`,
  ];
}

function timingRow(s, extra = '') {
  const tp = throughputMiBps(s.bytes, s.stats?.medianMs);
  return `| \`${s.id}\` | ${s.stats?.samples ?? 0} | ${formatMs(s.stats?.medianMs)} | ${formatMs(s.stats?.minMs)} | ${formatMs(s.stats?.meanMs)} | ${formatMs(s.stats?.p95Ms)} | ${formatNumber(tp)} | ${extra} |`;
}

export function buildMarkdown(result) {
  const { environment: env, parameters: params, scenarios } = result;
  const out = [];

  out.push('# Experiment 005 — chunk size, concurrency and durability sweep');
  out.push('');
  out.push(`Generated: ${result.finishedAt}  `);
  out.push(`Schema: \`${result.schema}\``);
  out.push('');
  out.push('## Environment');
  out.push('');
  out.push(...envLines(env));
  out.push('');
  out.push('## Parameters');
  out.push('');
  out.push(`- Total payload per scenario: ${params.totalMB} MiB`);
  out.push(`- Measured iterations: ${params.iterations} (+ ${params.warmup} warm-up)`);
  out.push(`- Chunk sizes tested: ${params.chunkSizesKB.join(', ')} KiB`);
  out.push(`- Concurrency levels: ${params.concurrencyLevels.join(', ')}`);
  out.push(`- Batch workload: ${params.fileCount} files × ${(params.fileBytes / 1024 ** 2).toFixed(2)} MiB`);
  out.push(`- Durability workload: ${params.durabilityFiles} files × ${(params.durabilityBytes / 1024 ** 2).toFixed(2)} MiB`);
  out.push('- Cache state: **warm page cache**, local NVMe, single machine');
  out.push('');

  const groups = [
    { key: 'chunk', title: 'Chunk-size sweep (single large file)', extraHeader: 'Chunk KiB', extra: (s) => s.params?.chunkKB ?? '-' },
    { key: 'concurrency', title: 'Concurrency sweep — default libuv pool', extraHeader: 'C / pool', extra: (s) => `${s.params?.concurrency ?? '-'} / ${s.params?.uvThreadpool ?? '-'}` },
    { key: 'concurrency-uv', title: `Concurrency sweep — UV_THREADPOOL_SIZE=${params.uvThreadpool} (child process)`, extraHeader: 'C / pool', extra: (s) => `${s.params?.concurrency ?? '-'} / ${s.params?.uvThreadpool ?? '-'}` },
    { key: 'durability', title: 'Durability policy (batch of files)', extraHeader: 'Policy', extra: (s) => s.params?.policy ?? '-' },
  ];

  for (const group of groups) {
    const rows = scenarios.filter((s) => s.group === group.key);
    if (rows.length === 0) continue;
    out.push(`## ${group.title}`);
    out.push('');
    out.push(`| Scenario | Runs | Median ms | Min ms | Mean ms | p95 ms | MiB/s (median) | ${group.extraHeader} |`);
    out.push('|---|---:|---:|---:|---:|---:|---:|---|');
    for (const s of rows) out.push(timingRow(s, group.extra(s)));
    out.push('');

    if (group.key.startsWith('concurrency')) {
      out.push('| Scenario | Files/s (median) | Aggregate MiB/s |');
      out.push('|---|---:|---:|');
      for (const s of rows) {
        const filesPerSec =
          s.params?.fileCount && s.stats?.medianMs
            ? s.params.fileCount / (s.stats.medianMs / 1000)
            : null;
        out.push(`| \`${s.id}\` | ${formatNumber(filesPerSec, 0)} | ${formatNumber(throughputMiBps(s.bytes, s.stats?.medianMs))} |`);
      }
      out.push('');
    }
  }

  out.push('## How to read these results');
  out.push('');
  out.push('- **Chunk size**: with warm cache, syscall count and per-call overhead');
  out.push('  trade off against buffer memory. Very small chunks (4–16 KiB) usually lose;');
  out.push('  beyond ~256 KiB–1 MiB gains flatten. The exact knee is OS/workload dependent.');
  out.push('- **Concurrency and the libuv pool**: Node file IO runs on libuv\'s thread');
  out.push('  pool, which defaults to **4 threads**. Parallel `fs` operations beyond 4 can');
  out.push('  queue in-process; the `-uv24` rows re-run the same sweep in a child process');
  out.push(`  with \`UV_THREADPOOL_SIZE=${params.uvThreadpool}\` to expose that ceiling.`);
  out.push('- These are still **warm-cache** numbers; they show the software/threading');
  out.push('  ceiling, not raw NAND throughput. Cold-cache and io_uring/IOCP experiments');
  out.push('  are separate (experiment 004).');
  out.push('- **Durability**: buffered writes return at page-cache handoff; per-file fsync');
  out.push('  is the safe-but-slow extreme; batch fsync (write all, sync all) separates');
  out.push('  the write phase from the flush phase and can amortize waiting.');
  out.push('');

  return out.join('\n');
}
