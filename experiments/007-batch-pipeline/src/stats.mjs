// Small dependency-free statistics helpers for benchmark samples.

export const MiB = 1024 * 1024;

export function round(value, digits = 3) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function percentileSorted(sorted, p) {
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  const a = sorted[base];
  const b = sorted[Math.min(base + 1, sorted.length - 1)];
  return a + (b - a) * rest;
}

/**
 * Summarize an array of numeric samples.
 * @param {number[]} samples
 */
export function summarize(samples) {
  const xs = samples.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (xs.length === 0) return null;

  const sum = xs.reduce((acc, x) => acc + x, 0);
  const mean = sum / xs.length;
  const variance =
    xs.length > 1
      ? xs.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (xs.length - 1)
      : 0;

  return {
    samples: xs.length,
    medianMs: round(percentileSorted(xs, 0.5), 3),
    minMs: round(xs[0], 3),
    maxMs: round(xs[xs.length - 1], 3),
    meanMs: round(mean, 3),
    stdevMs: round(Math.sqrt(variance), 3),
    p95Ms: round(percentileSorted(xs, 0.95), 3),
  };
}

/** Throughput in MiB/s for a byte count and elapsed milliseconds. */
export function throughputMiBps(bytes, ms) {
  if (!Number.isFinite(bytes) || !Number.isFinite(ms) || ms <= 0) return null;
  return round(bytes / MiB / (ms / 1000), 2);
}

export function formatMs(value) {
  return value === null || value === undefined ? '-' : value.toFixed(2);
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return '-';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

export function formatNumber(value, digits = 2) {
  return value === null || value === undefined ? '-' : value.toFixed(digits);
}
