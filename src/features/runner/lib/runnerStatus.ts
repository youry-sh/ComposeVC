/**
 * Runner status normalisation (spec v1, M1 / D3).
 *
 * Pure helpers only: no React, no fs, no imports from `src/components`.
 * This module is the single source of truth for the runner status vocabulary and
 * for the rule that turns a persisted `status:"running"` report into an honest
 * UI status.
 */

/** Canonical status vocabulary — the on-disk / IPC names are unchanged. */
export const RUNNER_STATUS = {
  running: "running",
  queued: "queued",
  success: "success",
  error: "error",
  /** Manual stop (D3): terminal, never "still running". */
  stopped: "stopped",
  /** Recovery after an app restart (M2): terminal, nothing will update it. */
  interrupted: "interrupted",
  idle: "idle",
} as const;

export type RunnerStatus = (typeof RUNNER_STATUS)[keyof typeof RUNNER_STATUS];

/** Statuses that mean "the run is over" — no further event will arrive. */
export const TERMINAL_STATUSES: readonly RunnerStatus[] = [
  RUNNER_STATUS.success,
  RUNNER_STATUS.error,
  RUNNER_STATUS.stopped,
  RUNNER_STATUS.interrupted,
];

/** Default "no signal" threshold for a live run (M3: heartbeat every 5 s). */
export const DEFAULT_STALE_THRESHOLD_MS = 30_000;

/**
 * `error` value the engine stores for a manual stop (D3: `interrupted` plus this
 * marker must be shown as "остановлен", not as "прервано рестартом").
 */
export const STOP_ERROR_MARKER = "stopped by user";

/** Why a report's own status could not be trusted (single literal source). */
export const STALE_REASON = {
  /** `running`, but the runId is not in the engine's set of live runs. */
  notActive: "not-active",
  /** `running`, but the report was written in another app session (`bootId` mismatch). */
  bootMismatch: "boot-mismatch",
  /** `running`, but `finishedAt` is already set — the record contradicts itself. */
  inconsistent: "inconsistent",
} as const;

export type StaleReason = (typeof STALE_REASON)[keyof typeof STALE_REASON];

/** Human-readable hints for `StaleReason` (UI tooltips). */
export const STALE_REASON_LABELS: Readonly<Record<StaleReason, string>> = {
  [STALE_REASON.notActive]: "ран не найден в движке",
  [STALE_REASON.bootMismatch]: "запуск был в другой сессии",
  [STALE_REASON.inconsistent]: "отчёт не согласован",
};

/**
 * Structural view of a report — `RunnerReportSummary` / `RunnerReport` from
 * `src/types/index.ts` are assignable as-is; nothing outside those fields is read.
 */
export interface ReportStatusLike {
  id?: string | null;
  /** Alias carried by `RunnerProgressPayload` (events name the field `reportId`). */
  reportId?: string | null;
  status?: string | null;
  bootId?: string | null;
  startedAt?: number | null;
  finishedAt?: number | null;
  heartbeatAt?: number | null;
  error?: string | null;
}

export interface StatusNormalizeContext {
  /** Live runIds known to the engine (`runner:list` + `runner:progress`). */
  activeRunIds: Set<string>;
  /** bootId of the currently running app process. */
  currentBootId: string;
}

export interface NormalizedReportStatus {
  status: string;
  staleReason: StaleReason | null;
}

/** Lowercased, trimmed status/error text; `""` for nullish input. */
export function normalizeStatusValue(status?: string | null): string {
  return String(status ?? "")
    .trim()
    .toLowerCase();
}

/** True for the `error` values the engine uses to mark a manual stop (D3). */
export function isStopError(error?: string | null): boolean {
  const text = normalizeStatusValue(error);
  if (!text) return false;
  return text === "stop by user" || text.startsWith("stopped");
}

/** `success | error | stopped | interrupted` — see M1. */
export function isTerminal(status?: string | null): boolean {
  const normalized = normalizeStatusValue(status);
  if (!normalized) return false;
  return TERMINAL_STATUSES.some((terminal) => terminal === normalized);
}

/**
 * Tolerant timestamp parser: accepts epoch milliseconds, ISO strings, dates and
 * numeric strings. Returns `null` when the value carries no usable time.
 */
export function toTimestamp(
  value?: number | string | Date | null,
): number | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * "No signal for too long": `lastAt` older than `thresholdMs` relative to `now`.
 * Missing / unparsable time is not stale (there is nothing to measure against).
 */
export function isStale(
  lastAt?: number | string | Date | null,
  now: number = Date.now(),
  thresholdMs: number = DEFAULT_STALE_THRESHOLD_MS,
): boolean {
  const last = toTimestamp(lastAt);
  if (last == null) return false;
  const reference = toTimestamp(now) ?? Date.now();
  const threshold = Number.isFinite(thresholdMs)
    ? Math.max(0, thresholdMs)
    : DEFAULT_STALE_THRESHOLD_MS;
  return reference - last >= threshold;
}

/** UI text for a stale reason ("" when the status is trustworthy). */
export function staleReasonLabel(reason?: StaleReason | null): string {
  if (!reason) return "";
  return STALE_REASON_LABELS[reason] ?? "";
}

/**
 * M1 rules. `stopped` is already a terminal status (manual stop); `interrupted`
 * is reserved for recovery after an app restart.
 *
 * - not `running` → returned as is (an `interrupted` report carrying the
 *   "stopped by user" marker is reclassified to `stopped`, D3);
 * - `running` + foreign `bootId` → `interrupted` / "boot-mismatch";
 * - `running` + `finishedAt` already set → `interrupted` / "inconsistent";
 * - `running` + runId missing from `activeRunIds` → `interrupted` / "not-active";
 * - `running` + own bootId + live runId → stays `running`.
 *
 * `ctx` is required on purpose: without the engine's live run set and current
 * bootId a persisted `running` record cannot be vouched for at all.
 */
export function normalizeReportStatus(
  report: ReportStatusLike | null,
  ctx: StatusNormalizeContext,
): NormalizedReportStatus {
  const status =
    normalizeStatusValue(report?.status) || RUNNER_STATUS.idle;

  if (status === RUNNER_STATUS.interrupted) {
    return isStopError(report?.error)
      ? { status: RUNNER_STATUS.stopped, staleReason: null }
      : { status: RUNNER_STATUS.interrupted, staleReason: null };
  }

  if (status !== RUNNER_STATUS.running) {
    return { status, staleReason: null };
  }

  const currentBootId = normalizeStatusValue(ctx?.currentBootId);
  const reportBootId = normalizeStatusValue(report?.bootId);
  if (reportBootId && currentBootId && reportBootId !== currentBootId) {
    return { status: RUNNER_STATUS.interrupted, staleReason: STALE_REASON.bootMismatch };
  }

  if (report?.finishedAt != null) {
    return { status: RUNNER_STATUS.interrupted, staleReason: STALE_REASON.inconsistent };
  }

  const activeRunIds = ctx?.activeRunIds;
  const reportId = String(report?.id ?? report?.reportId ?? "").trim();
  const isActive =
    !!reportId &&
    !!activeRunIds &&
    typeof activeRunIds.has === "function" &&
    activeRunIds.has(reportId);

  if (!isActive) {
    return { status: RUNNER_STATUS.interrupted, staleReason: STALE_REASON.notActive };
  }

  return { status: RUNNER_STATUS.running, staleReason: null };
}
