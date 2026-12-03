/**
 * Memory-dig timer: stored as minutes (fractions = seconds), 10 s – 60 min,
 * whole seconds — same rule as the backend `clampDigMinutes`.
 */
const MIN_SECONDS = 10;
const MAX_SECONDS = 60 * 60;

export function clampDigMinutes(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes <= 0) return 1;
  const seconds = Math.round(Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, minutes * 60)));
  return seconds / 60;
}

/** "30с", "2м", "1м 30с". */
export function formatDigDuration(minutes: number): string {
  const total = Math.round(clampDigMinutes(minutes) * 60);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (!m) return `${s}с`;
  return s ? `${m}м ${s}с` : `${m}м`;
}

/**
 * Accepts "45с" / "45s" / "45 сек", "2м" / "2m" / "2 мин", "1м 30с", "1:30",
 * and a bare number (minutes, "1,5" ok). Returns minutes or null.
 */
export function parseDigDuration(raw: string): number | null {
  const text = raw.trim().toLowerCase().replace(",", ".");
  if (!text) return null;
  const clock = /^(\d+):([0-5]?\d)$/.exec(text);
  if (clock) return clampDigMinutes(Number(clock[1]) + Number(clock[2]) / 60);
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(с|сек\S*|s|sec\S*|м|мин\S*|m|min\S*)?/g)];
  if (!parts.length || parts.map((p) => p[0]).join("").replace(/\s+/g, "") !== text.replace(/\s+/g, "")) return null;
  let minutes = 0;
  for (const [, value, unit] of parts) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    minutes += unit && /^(с|s)/.test(unit) ? n / 60 : n;
  }
  return minutes > 0 ? clampDigMinutes(minutes) : null;
}
