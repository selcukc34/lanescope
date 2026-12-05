// Small text helpers of the panel (pure). The texts of search results
// shared with Lanescope are in lanescope-core/search-text.

/** "14.8 MB", "512 KB", "900 B". */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** "3.2 s", "450 ms". */
export function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

/** "09:41", local time. */
export function formatClock(at: Date): string {
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

/** "Downloaded 09:41 · 14.8 MB · 3.2 s". */
export function sourceLine(verb: 'Downloaded' | 'Opened', at: Date, bytes: number, ms: number): string {
  return `${verb} ${formatClock(at)} · ${formatBytes(bytes)} · ${formatDuration(ms)}`;
}

/** "Downloading… 45% (6.7 of 14.8 MB)", or "Downloading… 6.7 MB" without a total. */
export function progressText(received: number, total?: number): string {
  if (total === undefined || total <= 0) return `Downloading… ${formatBytes(received)}`;
  const pct = Math.min(100, Math.floor((received / total) * 100));
  return `Downloading… ${pct}% (${formatBytes(received)} of ${formatBytes(total)})`;
}
