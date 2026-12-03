import type { AccountUsage, QuotaWindow } from "./usageTypes";

export function formatReset(iso?: string | null) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

/** Full grouped counter (`6,669,109,084`) — digit strings keep trillions+ exact. */
export function formatBigCount(value?: string | number | null): string {
  if (value == null || value === "") return "0";
  let s = String(value).trim().replace(/[,_\s]/g, "");
  if (!s) return "0";
  if (!/^\d+$/.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0) return "0";
    s = String(Math.trunc(n));
  }
  s = s.replace(/^0+(?=\d)/, "") || "0";
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function formatUsageTime(ts?: number | null) {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "—";
  }
}

/** Compare two digit-strings (or numbers) as magnitude for bar widths — BigInt-safe via prefix. */
export function digitSharePct(value?: string | number | null, maxDigits?: string | null): number {
  const t = String(value ?? "0").replace(/\D/g, "") || "0";
  const m = String(maxDigits ?? "0").replace(/\D/g, "") || "0";
  if (t === "0" || m === "0") return 0;
  const maxLen = Math.max(t.length, m.length);
  const a = Number(t.padStart(maxLen, "0").slice(0, 10));
  const b = Number(m.padStart(maxLen, "0").slice(0, 10));
  if (!b) return 0;
  return Math.max(2, Math.min(100, Math.round((a / b) * 100)));
}

export function digitMagnitude(value?: string | number | null): number {
  const t = String(value ?? "0").replace(/\D/g, "") || "0";
  if (t === "0") return 0;
  const head = Number(t.slice(0, 12));
  return Number.isFinite(head) ? head : 0;
}

/** UI Usage column: Codex session, Claude primary/session_5h, Kiro session/agentic_request */
export function pickUsageQuota(usage?: AccountUsage | null): QuotaWindow | null {
  const q = usage?.quotas;
  if (!q || typeof q !== "object") return null;
  return (
    q.daily ||
    q.monthly ||
    q.session ||
    q.primary ||
    q.session_5h ||
    q.agentic_request ||
    q.credit ||
    null
  );
}

/** UI Weekly column: weekly / secondary / free-trial mirror */
export function pickWeeklyQuota(usage?: AccountUsage | null): QuotaWindow | null {
  const q = usage?.quotas;
  if (!q || typeof q !== "object") return null;
  return (
    q.weekly ||
    q.secondary ||
    q.supergrok ||
    q.agentic_request_freetrial ||
    q.credit_freetrial ||
    null
  );
}
