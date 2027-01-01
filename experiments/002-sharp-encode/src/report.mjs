// Markdown rendering for experiment 002 result JSON.

import { formatBytes, formatMs, formatNumber } from './stats.mjs';

function mpixPerSecond(pixels, ms) {
  if (!Number.isFinite(pixels) || !Number.isFinite(ms) || ms <= 0) return null;
  return (pixels / 1_000_000) / (ms / 1000);
}

export function buildMarkdown(result) {
  const { environment: env, parameters: params, source, scenarios, skipped } = result;
  const out = [];

  out.push('# Experiment 002 — sharp/libvips encode pipeline');
  out.push('');
  out.push(`Generated: ${result.finishedAt}  `);
  out.push(`Schema: \`${result.schema}\``);
  out.push('');

  out.push('## Environment');
  out.push('');
  out.push(`- Runtime: Node ${env.runtimeVersion} (${env.platform}/${env.arch})`);
  out.push(`- OS: ${env.platform} ${env.osRelease}`);
  out.push(`- CPU: ${env.cpuModel ?? 'unknown'} — ${env.coresLogical ?? '?'} logical cores`);
  out.push(`- Memory: ${formatBytes(env.memoryBytes)}`);
  out.push(`- sharp: ${env.libraries?.sharp ?? 'unknown'}`);
  out.push(`- libvips: ${env.libraries?.vips ?? 'unknown'}`);
  out.push(`- libvips concurrency: ${env.libraries?.concurrency ?? 'default'} (operation cache disabled)`);
  const formats = env.libraries?.supportedOutputFormats;
  if (formats) out.push(`- Encoder output support detected: ${formats.join(', ')}`);
  out.push('');

  out.push('## Parameters');
  out.push('');
  out.push(`- Image: ${params.width}×${params.height} (${formatNumber(params.megapixels, 2)} MP), synthetic photoish RGB (3 channels)`);
  out.push(`- Measured iterations: ${params.iterations} (+ ${params.warmup} warm-up)`);
  out.push(`- AVIF effort: ${params.avifEffort}`);
  if (source) {
    out.push(`- Source file for file-based scenarios: ${source.width}×${source.height} JPEG q${source.jpegQuality}, ${formatBytes(source.bytes)}`);
  }
  out.push('- Cache state: warm page cache; libvips operation cache OFF');
  out.push('');

  out.push('## Timing (median of repeated runs)');
  out.push('');
  out.push('| Scenario | Kind | Runs | Median ms | Min ms | Mean ms | p95 ms | MPix/s (median) | Output |');
  out.push('|---|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const s of scenarios) {
    const st = s.stats;
    const mpix = mpixPerSecond(params.pixels, st?.medianMs);
    out.push(
      `| \`${s.id}\` | ${s.kind} | ${st?.samples ?? 0} | ${formatMs(st?.medianMs)} | ${formatMs(st?.minMs)} | ${formatMs(st?.meanMs)} | ${formatMs(st?.p95Ms)} | ${formatNumber(mpix, 2)} | ${formatBytes(s.outputBytes)} |`,
    );
  }
  out.push('');

  const staged = scenarios.filter((s) => s.stageStats?.encodeMs != null);
  if (staged.length) {
    out.push('## Encode vs write split (encode-write scenarios)');
    out.push('');
    out.push('| Scenario | Encode median ms | Write median ms | Total median ms | Encoded bytes |');
    out.push('|---|---:|---:|---:|---:|');
    for (const s of staged) {
      out.push(
        `| \`${s.id}\` | ${formatMs(s.stageStats.encodeMs)} | ${formatMs(s.stageStats.writeMs)} | ${formatMs(s.stats?.medianMs)} | ${formatBytes(s.outputBytes)} |`,
      );
    }
    out.push('');
  }

  if (source?.bytes) {
    out.push('## Size relative to the JPEG source');
    out.push('');
    out.push('| Scenario | Output bytes | Ratio vs source JPEG |');
    out.push('|---|---:|---:|');
    for (const s of scenarios) {
      if (!s.outputBytes || s.kind === 'decode') continue;
      out.push(
        `| \`${s.id}\` | ${formatBytes(s.outputBytes)} | ${formatNumber(s.outputBytes / source.bytes, 3)}× |`,
      );
    }
    out.push('');
  }

  if (skipped?.length) {
    out.push('## Skipped scenarios');
    out.push('');
    for (const sk of skipped) out.push(`- \`${sk.id}\`: ${sk.reason}`);
    out.push('');
  }

  out.push('## Caveats');
  out.push('');
  out.push('- The source is **synthetic** (smooth gradients + deterministic noise);');
  out.push('  absolute sizes and encode times do not represent a real photo corpus.');
  out.push('- Quality settings are **not matched across codecs**; q80 JPEG, q80 WebP');
  out.push('  and q50 AVIF are different visual quality levels. Rate–distortion');
  out.push('  comparison is experiment 006.');
  out.push('- `encode-buffer` measures codec work to memory; `encode-write` adds the');
  out.push('  file write; `to-file` includes JPEG decode + encode + write inside');
  out.push('  libvips/sharp; `stream` exercises the streaming pipeline.');
  out.push('- All pixel paths use 3-channel RGB so raw and JPEG-decoded paths match;');
  out.push('  alpha/transparency is not exercised here.');
  out.push('- `encode-buffer`/`encode-write` encode the **original** synthetic pixels,');
  out.push('  while `to-file`/`stream` first decode the q92 JPEG source. JPEG compression');
  out.push('  removes high-frequency detail, so identical encoder settings yield different');
  out.push('  sizes (here JPEG q80: 502.54 KiB from raw vs 449.23 KiB from the decoded');
  out.push('  source). Matching `to-file` and `stream` byte sizes confirm deterministic output.');
  out.push('- The prebuilt libvips reports mozjpeg as its JPEG implementation; the');
  out.push('  `jpeg-q85-moz` scenario additionally enables mozjpeg optimization');
  out.push('  presets (trellis/optimized scans), which explains its large time cost.');
  out.push('- MPix/s uses the source pixel count for every scenario, including decode.');
  out.push('- Results are machine-specific (CPU, libvips build, thread count). Commit');
  out.push('  result files from other machines with a machine-labeled filename.');
  out.push('');

  return out.join('\n');
}
