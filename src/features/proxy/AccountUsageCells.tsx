import type { AccountUsage, QuotaWindow } from "./usageTypes";
import { formatBigCount, formatReset } from "./usageFormatters";

export function BalanceCell({ usage }: { usage?: AccountUsage | null }) {
  const balances = Array.isArray(usage?.detail?.balances)
    ? usage.detail.balances
        .map((item) => ({
          currency: String(item?.currency || "").trim().toUpperCase(),
          remaining: Number(item?.remaining),
        }))
        .filter((item) => item.currency && Number.isFinite(item.remaining))
    : [];
  const fallback = Number(usage?.remaining ?? usage?.balance);
  const rows = balances.length
    ? balances
    : Number.isFinite(fallback)
      ? [{ currency: usage?.unit || "USD", remaining: fallback }]
      : [];
  if (!rows.length) return <span className="text-ink-500">—</span>;
  const title = rows.map((item) => `${item.currency} ${item.remaining.toFixed(5)}`).join(" · ");
  return (
    <div className="min-w-[7rem] font-mono" title={title}>
      {rows.map((item) => {
        const color =
          item.remaining <= 0
            ? "text-status-err"
            : item.remaining < 1
              ? "text-status-warn"
              : "text-ink-800";
        return (
          <div key={item.currency} className="whitespace-nowrap">
            <span className={`text-[12px] ${color}`}>{item.remaining.toLocaleString()}</span>
            <span className="ml-1 text-[9px] text-ink-500">{item.currency}</span>
          </div>
        );
      })}
    </div>
  );
}

export function QuotaCell({ q }: { q?: QuotaWindow | null }) {
  if (!q) return <span className="text-ink-500">—</span>;
  const pct = Math.min(100, Math.max(0, q.usedPercent));
  const color =
    pct >= 90 ? "bg-status-err" : pct >= 70 ? "bg-status-warn" : "bg-ink-600";
  const detail =
    q.used != null && q.total != null
      ? `${formatBigCount(q.used)}/${formatBigCount(q.total)}`
      : `${Math.round(pct)}%`;
  const label =
    q.name === "monthly"
      ? "mo"
      : q.name === "daily"
        ? "24h"
        : q.name === "supergrok"
          ? "wk"
        : q.name === "weekly"
          ? "wk"
          : q.name === "credits"
            ? "cr"
            : q.name === "on_demand"
              ? "od"
              : q.name === "agentic_request"
                ? "ag"
                : q.name === "session" || q.name === "session_5h"
                  ? "5h"
                  : q.name
                    ? String(q.name).slice(0, 3)
                    : "";
  return (
    <div className="min-w-[7rem] space-y-0.5" title={q.name ? `${q.name} · ${detail}` : detail}>
      <div className="flex justify-between text-[9px] text-ink-500 font-mono">
        <span>
          {label ? `${label} ` : ""}
          {detail}
        </span>
        <span className="text-ink-500/80">{formatReset(q.resetAt)}</span>
      </div>
      <div className="h-1 rounded-full bg-ink-200 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
