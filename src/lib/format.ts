export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** ((originalSize - optimizedSize) / originalSize) * 100 — negative when the output is larger. */
export function reduction(original: number, optimized: number): number {
  return ((original - optimized) / original) * 100;
}

export function formatReduction(original: number, optimized: number): string {
  const r = reduction(original, optimized);
  return r >= 0 ? `−${r.toFixed(1)}%` : `+${Math.abs(r).toFixed(1)}% larger`;
}

export function bitsPerPixel(bytes: number, width: number, height: number): number {
  return (bytes * 8) / (width * height);
}

export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
}

/** Estimate only: assumes a sustained 9 Mbps link (typical "good 4G"), ignores latency. */
export const EST_BANDWIDTH_MBPS = 9;
export function estimateDownloadMs(bytes: number): number {
  return ((bytes * 8) / (EST_BANDWIDTH_MBPS * 1_000_000)) * 1000;
}
