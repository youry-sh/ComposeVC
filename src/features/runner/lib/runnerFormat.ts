/**
 * Runner presentation helpers (spec v1, 5.1).
 *
 * Formatters moved here 1:1 from `RunnerWorkspace.tsx` (~55-110): `formatWhen`,
 * `formatDuration`, `statusClass`, `statusLabel`, `triggerLabel`, `shortPath`.
 * Added: counters and the progress/ago formatters used by the header and the
 * live "running" row.
 *
 * Pure module: no React, no side effects, no fs. All status texts live in
 * `STATUS_LABELS` below — there must not be a second set of labels.
 */

import type { RunnerJob } from "../../../types";
import { RUNNER_STATUS, normalizeStatusValue, toTimestamp } from "./runnerStatus";

/** Every status label in one place (UI renders only these texts). */
export const STATUS_LABELS: Readonly<Record<string, string>> = {
  [RUNNER_STATUS.running]: "работает",
  [RUNNER_STATUS.queued]: "в очереди",
  [RUNNER_STATUS.success]: "успех",
  [RUNNER_STATUS.error]: "ошибка",
  // Manual stop stays the existing lowercase label ("не меняя существующие метки").
  [RUNNER_STATUS.stopped]: "остановлен",
  // Recovery after an app restart — distinct from a manual stop.
  [RUNNER_STATUS.interrupted]: "Прервано рестартом",
  [RUNNER_STATUS.idle]: "ожидание",
};

/** Status → text colour class (Tailwind palette already used by the tab). */
export const STATUS_CLASSES: Readonly<Record<string, string>> = {
  [RUNNER_STATUS.running]: "text-sky-400",
  [RUNNER_STATUS.success]: "text-emerald-400",
  [RUNNER_STATUS.error]: "text-rose-400",
  [RUNNER_STATUS.stopped]: "text-amber-400",
  [RUNNER_STATUS.queued]: "text-amber-400",
  [RUNNER_STATUS.interrupted]: "text-orange-400",
};

const STATUS_FALLBACK_CLASS = "text-ink-500";
const EMPTY_VALUE = "—";

/** Normalised status key, `"idle"` for empty input (keeps the 1:1 behaviour). */
function statusKey(status?: string | null): string {
  return normalizeStatusValue(status) || RUNNER_STATUS.idle;
}

/** Date/time for display; `—` when there is nothing to show. */
export function formatWhen(ts?: number | null): string {
  if (!ts) return EMPTY_VALUE;
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return EMPTY_VALUE;
  }
}

/** Compact duration: `850мс`, `42с`, `3м 5с`, `1ч 20м`. */
export function formatDuration(ms: number): string {
  const n = Math.max(0, Number(ms) || 0);
  if (n < 1000) return `${n}мс`;
  const sec = Math.round(n / 1000);
  if (sec < 60) return `${sec}с`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  if (min < 60) return rem ? `${min}м ${rem}с` : `${min}м`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}ч ${m}м` : `${h}ч`;
}

/** Text colour class for a status. */
export function statusClass(status?: string | null): string {
  return STATUS_CLASSES[statusKey(status)] ?? STATUS_FALLBACK_CLASS;
}

/** Human label for a status; unknown statuses fall back to the raw value. */
export function statusLabel(status?: string | null): string {
  const key = statusKey(status);
  return STATUS_LABELS[key] ?? key;
}

const WEEKDAY_SHORT = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

/** Trigger description: `каждые 15 мин` / `09:00, 18:00 · Пн Ср` / `один раз · 05.12 10:00` / `вручную`. */
export function triggerLabel(runner: Pick<RunnerJob, "trigger">): string {
  const trigger = runner?.trigger;
  if (trigger?.type === "interval") return `каждые ${trigger.intervalMinutes} мин`;
  if (trigger?.type === "daily") {
    const days = trigger.days?.length ? trigger.days.map((d) => WEEKDAY_SHORT[d]).join(" ") : "ежедневно";
    return `${(trigger.times || []).join(", ")} · ${days}`;
  }
  if (trigger?.type === "once") {
    return `один раз · ${new Date(trigger.at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
  }
  return "вручную";
}

/** Tail-truncated path for narrow cells; `—` for an empty path. */
export function shortPath(p?: string | null, max = 48): string {
  const s = String(p || "").trim();
  if (!s) return EMPTY_VALUE;
  if (s.length <= max) return s;
  return `…${s.slice(-(max - 1))}`;
}

/**
 * Elapsed time for the "нет сигнала N с" line (M5). Reuses `formatDuration`
 * units, but never shows milliseconds: anything under a second reads `0с`.
 */
export function formatAgo(ms?: number | null): string {
  const n = Math.max(0, Number(ms) || 0);
  if (n < 1000) return "0с";
  return formatDuration(n);
}

/**
 * Stepped progress of tool steps: `шаг 3 из 10` (clamped to `total`),
 * `шаг 3` when the total is unknown, `—` when there is nothing to show.
 */
export function formatStepProgress(
  step?: number | null,
  total?: number | null,
): string {
  const totalNum =
    total != null && Number.isFinite(Number(total))
      ? Math.max(0, Math.floor(Number(total)))
      : null;
  const stepNum =
    step != null && Number.isFinite(Number(step))
      ? Math.max(0, Math.floor(Number(step)))
      : null;

  if (stepNum == null && !totalNum) return EMPTY_VALUE;

  const current = stepNum ?? 0;
  if (totalNum) return `шаг ${Math.min(current, totalNum)} из ${totalNum}`;
  return `шаг ${current}`;
}

/** Item shape accepted by the counters (RunnerJob / RunnerReportSummary). */
export interface StatusCarrier {
  status?: string | null;
  running?: boolean;
  queued?: boolean;
}

/** Item shape accepted by `countRunsToday`. */
export interface StartedAtCarrier {
  startedAt?: number | string | null;
}

function countItems<T>(
  items: readonly (T | null | undefined)[] | null | undefined,
  predicate: (item: T | null | undefined) => boolean,
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  let total = 0;
  for (const item of items) {
    if (predicate(item)) total += 1;
  }
  return total;
}

/** Runners currently executing (live flag or `running` status). */
export function countRunning(
  items?: readonly (StatusCarrier | null | undefined)[] | null,
): number {
  return countItems(
    items,
    (item) =>
      item?.running === true ||
      normalizeStatusValue(item?.status) === RUNNER_STATUS.running,
  );
}

/** Runners waiting for a free slot (`queued`). */
export function countQueued(
  items?: readonly (StatusCarrier | null | undefined)[] | null,
): number {
  return countItems(
    items,
    (item) =>
      item?.queued === true ||
      normalizeStatusValue(item?.status) === RUNNER_STATUS.queued,
  );
}

/** Local midnight (00:00:00.000 in the user's timezone) for `now`. */
export function startOfLocalDay(now: number | Date = Date.now()): number {
  const reference = toTimestamp(now) ?? Date.now();
  const date = new Date(reference);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * "Запусков сегодня" (D6): reports whose `startedAt` is at/after local midnight.
 * Caller decides whether hidden reports take part (pass an already filtered list).
 */
export function countRunsToday(
  items?: readonly (StartedAtCarrier | null | undefined)[] | null,
  now: number | Date = Date.now(),
): number {
  const dayStart = startOfLocalDay(now);
  return countItems(items, (item) => {
    const startedAt = toTimestamp(item?.startedAt);
    return startedAt != null && startedAt >= dayStart;
  });
}

/** Reports that ended with an error. */
export function countErrors(
  items?: readonly (StatusCarrier | null | undefined)[] | null,
): number {
  return countItems(
    items,
    (item) => normalizeStatusValue(item?.status) === RUNNER_STATUS.error,
  );
}
