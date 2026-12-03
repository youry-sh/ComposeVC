/**
 * Изолированная задача: сводка по журналу жизненного цикла ядра.
 *
 * Живёт в worker'е: даже если журнал разрастётся до десятков тысяч записей,
 * агрегация не тронет кадры интерфейса. Модуль, который её вызывает, не знает
 * ничего о worker'ах — только имя задачи `kernel/log-histogram`.
 */

export interface LogHistogramEntry {
  at: number;
  moduleId: string;
  event: string;
  ms?: number;
}

export interface LogHistogramInput {
  entries: LogHistogramEntry[];
  buckets?: number;
}

export interface LogHistogramBucket {
  /** Смещение от первой записи журнала, мс. */
  from: number;
  to: number;
  count: number;
}

export interface LogHistogramResult {
  total: number;
  spanMs: number;
  buckets: LogHistogramBucket[];
  events: Array<{ event: string; count: number }>;
  slowest: Array<{ moduleId: string; event: string; ms: number }>;
  avgMs: number | null;
}

const MAX_BUCKETS = 24;
const MIN_BUCKETS = 4;

export default function analyzeLog(input: LogHistogramInput): LogHistogramResult {
  const entries = Array.isArray(input?.entries)
    ? input.entries.filter(
        (entry): entry is LogHistogramEntry =>
          Boolean(entry) && typeof entry.at === "number" && Number.isFinite(entry.at)
      )
    : [];

  if (entries.length === 0) {
    return { total: 0, spanMs: 0, buckets: [], events: [], slowest: [], avgMs: null };
  }

  const times = entries.map((entry) => entry.at);
  const min = Math.min(...times);
  const max = Math.max(...times);
  const spanMs = Math.max(0, max - min);

  const requested = Math.floor(input?.buckets ?? 10);
  const count = Math.min(MAX_BUCKETS, Math.max(MIN_BUCKETS, Number.isFinite(requested) ? requested : 10));
  const size = spanMs > 0 ? spanMs / count : 1;

  const buckets: LogHistogramBucket[] = Array.from({ length: count }, (_, index) => ({
    from: Math.round(index * size),
    to: Math.round((index + 1) * size),
    count: 0,
  }));

  for (const entry of entries) {
    const index = spanMs > 0 ? Math.min(count - 1, Math.floor((entry.at - min) / size)) : 0;
    buckets[Math.max(0, index)].count += 1;
  }

  const eventCounts = new Map<string, number>();
  for (const entry of entries) {
    const key = entry.event || "unknown";
    eventCounts.set(key, (eventCounts.get(key) ?? 0) + 1);
  }
  const events = [...eventCounts.entries()]
    .map(([event, value]) => ({ event, count: value }))
    .sort((a, b) => b.count - a.count || a.event.localeCompare(b.event))
    .slice(0, 12);

  const timings = entries.filter(
    (entry): entry is LogHistogramEntry & { ms: number } =>
      typeof entry.ms === "number" && Number.isFinite(entry.ms)
  );
  const slowest = [...timings]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 6)
    .map((entry) => ({ moduleId: entry.moduleId, event: entry.event, ms: Math.round(entry.ms) }));

  const avgMs =
    timings.length > 0
      ? Math.round(timings.reduce((sum, entry) => sum + entry.ms, 0) / timings.length)
      : null;

  return { total: entries.length, spanMs, buckets, events, slowest, avgMs };
}
