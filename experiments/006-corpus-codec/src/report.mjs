// Markdown rendering for experiment 006 result JSON.

import { formatBytes, formatMs, formatNumber } from './stats.mjs';

function psnr(value) {
  return value === null || value === undefined ? '∞ (lossless)' : `${formatNumber(value, 2)} dB`;
}

export function buildMarkdown(result) {
  const { environment: env, corpus, parameters, aggregate } = result;
  const out = [];

  out.push('# Experiment 006 — real-corpus codec sweep with PSNR');
  out.push('');
  out.push(`Generated: ${result.finishedAt}  `);
  out.push(`Schema: \`${result.schema}\``);
  out.push('');

  out.push('## Environment');
  out.push('');
  out.push(`- Runtime: Node ${env.runtimeVersion} (${env.platform}/${env.arch})`);
  out.push(`- CPU: ${env.cpuModel ?? 'unknown'} — ${env.coresLogical ?? '?'} logical cores`);
  out.push(`- sharp: ${env.libraries?.sharp ?? 'unknown'} / libvips ${env.libraries?.vips ?? 'unknown'} (concurrency ${env.libraries?.concurrency ?? 'default'})`);
  out.push('');

  out.push('## Corpus and parameters');
  out.push('');
  if (corpus.source === 'kodak') {
    out.push(`- Corpus: **Kodak Lossless True Color** — ${corpus.imageCount} images (768×512 / 512×768), original PNG total ${formatBytes(corpus.totalSourceBytes)}`);
    out.push('- Integrity: every image SHA-256 verified against `manifests/kodak.json`');
  } else {
    out.push(`- Corpus: **synthetic** — ${corpus.imageCount} generated 768×512 RGB images (smoke/demo; not photographic evidence)`);
  }
  out.push(`- Encode timing: ${parameters.iterations} iteration(s) per image/setting; median across images is the headline statistic`);
  out.push(`- Quality metric: RGB PSNR of decoded output vs the original ${corpus.source === 'kodak' ? 'lossless PNG' : 'synthetic pixels'}`);
  out.push('- JPEG uses explicit 4:2:0 chroma subsampling; quality factors are NOT cross-codec quality matches');
  out.push('');

  out.push('## Aggregate results (median across images; total = sum over corpus)');
  out.push('');
  out.push('| Setting | Format | Lossless | Median bytes | Total bytes | bpp (median) | Encode ms (median) | Decode ms (median) | PSNR (median) | PSNR min |');
  out.push('|---|---|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const row of aggregate) {
    out.push(
      `| \`${row.id}\` | ${row.format} | ${row.lossless ? 'yes' : 'no'} | ${formatBytes(row.medianBytes)} | ${formatBytes(row.totalBytes)} | ${formatNumber(row.medianBpp, 3)} | ${formatMs(row.medianEncodeMs)} | ${formatMs(row.medianDecodeMs)} | ${psnr(row.medianPsnrDb)} | ${row.minPsnrDb === null || row.minPsnrDb === undefined ? '-' : formatNumber(row.minPsnrDb, 2)} |`,
    );
  }
  out.push('');

  out.push('## How to read this');
  out.push('');
  out.push('- Each codec setting is measured on **every** image; the table reports the');
  out.push('  median per-image size/time/PSNR plus the corpus total, so a single odd image');
  out.push('  cannot dominate. Per-image rows are in the CSV and JSON.');
  out.push('- **PSNR here is vs the original PNG**, which is the lossless reference for');
  out.push('  the Kodak corpus. Higher PSNR is better, but PSNR does not perfectly track');
  out.push('  perceived quality (SSIM/Butteraugli remain future work).');
  out.push('- The real trade-off is the three-way frontier of **size (bpp), time and');
  out.push('  quality (PSNR)**. Do not compare raw quality factors across formats.');
  out.push('- Encode times are single-image, warm, in-process numbers; batch throughput');
  out.push('  and worker-pool scaling are experiment 007.');
  out.push('- The Kodak set is small and photo-only (24 images). It is the standard');
  out.push('  compression-research corpus, but conclusions about screenshots, graphics,');
  out.push('  alpha or HDR need additional corpora.');
  out.push('');

  return out.join('\n');
}
