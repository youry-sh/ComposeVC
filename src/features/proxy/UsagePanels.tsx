import { RefreshCw } from "lucide-react";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import { ProviderIcon } from "./ProviderIcon";
import { UsageBar } from "./UsageBars";
import {
  IsometricActivityChart,
  TelemetrySplineChart,
  type ProxyDailyRow,
  type ProxyHourlyDay,
  type ProxyUsageEvent,
} from "./UsageCharts";
import { digitMagnitude, formatBigCount, formatUsageTime } from "./usageFormatters";
import "./vibeSettings.css";
import "./usagePanels.css";

export type UsageBucket = {
  requests?: string;
  promptTokens?: string;
  completionTokens?: string;
  totalTokens?: string;
  reasoningTokens?: string;
  cacheReadTokens?: string;
  cacheCreationTokens?: string;
  streamRequests?: string;
  jsonRequests?: string;
  errorRequests?: string;
};

export type UsageRow = UsageBucket & { id: string };

export type ProxyUsageStats = {
  totals?: UsageBucket;
  models?: UsageRow[];
  providers?: UsageRow[];
  daily?: ProxyDailyRow[];
  hourly?: ProxyHourlyDay[];
  events?: ProxyUsageEvent[];
  modelCount?: number;
  providerCount?: number;
  updatedAt?: number;
  createdAt?: number;
};

type ProviderMeta = { id: string; name?: string; custom?: boolean; isCustom?: boolean };

const LEDGER_ROWS = 14;

function sharePct(value: number, max: number): number {
  if (!max || value <= 0) return 0;
  return Math.max(1, Math.min(100, Math.round((value / max) * 100)));
}

export default function ProxyUsagePanels({
  stats,
  loading,
  busy,
  providers,
  onRefresh,
  onReset,
}: {
  stats: ProxyUsageStats | null;
  loading: boolean;
  running: boolean;
  busy: boolean;
  providers: ProviderMeta[];
  onRefresh: () => void;
  onReset: () => void;
  onToggleServer: () => void;
}) {
  const totals = stats?.totals ?? {};
  const models = stats?.models ?? [];
  const provs = stats?.providers ?? [];

  const promptMag = digitMagnitude(totals.promptTokens);
  const completionMag = digitMagnitude(totals.completionTokens);
  const reasoningMag = digitMagnitude(totals.reasoningTokens);
  const cacheReadMag = digitMagnitude(totals.cacheReadTokens);
  const tokenTotal = promptMag + completionMag;
  const pctIn = tokenTotal > 0 ? Math.round((promptMag / tokenTotal) * 100) : 0;
  const pctOut = tokenTotal > 0 ? Math.max(0, 100 - pctIn) : 0;

  const streamMag = digitMagnitude(totals.streamRequests);
  const jsonMag = digitMagnitude(totals.jsonRequests);
  const errorMag = digitMagnitude(totals.errorRequests);
  const requestsMag = digitMagnitude(totals.requests);
  const transportTotal = streamMag + jsonMag;
  const streamPct = transportTotal > 0 ? Math.round((streamMag / transportTotal) * 100) : 0;
  const errPct = requestsMag > 0 ? ((errorMag / requestsMag) * 100).toFixed(1) : "0";

  const maxProviderMag = provs.reduce((m, row) => Math.max(m, digitMagnitude(row.totalTokens)), 0);
  const ledger = models.slice(0, LEDGER_ROWS);
  const hasUsage =
    requestsMag > 0 || digitMagnitude(totals.totalTokens) > 0 || models.length > 0 || provs.length > 0;

  return (
    <div className="vb">
      <ChatMonoScroll className="vb-scroll" showScrollToBottom>
        <div className="vb-page">
          <section className="vb-hero">
            <div className="vb-hero-top">
              <div className="vb-hero-text">
                <span className="vb-eyebrow">02 · Usage &amp; telemetry</span>
                <h2 className="vb-hero-title">Traffic overview</h2>
                <span className="vb-hero-sub">
                  {loading ? "updating…" : `updated ${formatUsageTime(stats?.updatedAt)}`}
                  {stats?.createdAt ? ` · since ${formatUsageTime(stats.createdAt)}` : ""}
                </span>
              </div>
              <div className="vb-hero-actions">
                <button
                  type="button"
                  disabled={loading}
                  onClick={onRefresh}
                  className="vb-btn is-icon"
                  title="Refresh usage"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  disabled={busy || !hasUsage}
                  onClick={onReset}
                  className="vb-btn is-danger is-sm"
                  title="Zero all counters"
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="vb-stats" aria-label="Usage headline">
              <div className="vb-stat">
                <span className="vb-stat-label">Total tokens</span>
                <div className="vb-stat-value" title={formatBigCount(totals.totalTokens)}>
                  {formatBigCount(totals.totalTokens)}
                </div>
                <div className="vb-stat-hint">
                  in {pctIn}% · out {pctOut}%
                </div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Requests</span>
                <div className={`vb-stat-value ${errorMag > 0 ? "is-warn" : ""}`}>
                  {formatBigCount(totals.requests)}
                </div>
                <div className="vb-stat-hint">{errPct}% errors</div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Stream share</span>
                <div className={`vb-stat-value ${streamPct > 0 ? "is-on" : ""}`}>{streamPct}%</div>
                <div className="vb-stat-hint">
                  {cacheReadMag > 0 ? `cache ${formatBigCount(totals.cacheReadTokens)}` : `${formatBigCount(totals.jsonRequests)} json`}
                </div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Models / providers</span>
                <div className="vb-stat-value">
                  {stats?.modelCount ?? models.length} / {stats?.providerCount ?? provs.length}
                </div>
                <div className="vb-stat-hint">active endpoints</div>
              </div>
            </div>
          </section>

          {!hasUsage ? (
            <section className="vb-card">
              <div className="vb-card-body">
                <div className="vb-empty">
                  No traffic yet — send a request through the proxy and telemetry will populate automatically.
                </div>
              </div>
            </section>
          ) : (
            <>
              <div className="vb-grid pxu-charts-grid">
                <IsometricActivityChart
                  daily={stats?.daily ?? []}
                  models={models}
                  totalTokensStr={totals.totalTokens}
                  totalRequestsStr={totals.requests}
                />
                <TelemetrySplineChart
                  daily={stats?.daily ?? []}
                  hourly={stats?.hourly ?? []}
                  models={models}
                  promptTokens={promptMag}
                  completionTokens={completionMag}
                  reasoningTokens={reasoningMag}
                  cacheReadTokens={cacheReadMag}
                />
              </div>

              <div className="vb-grid">
                <section className="vb-card" aria-label="Models usage">
                  <header className="vb-card-head">
                    <div className="vb-card-titles">
                      <span className="vb-card-title">Models</span>
                      <span className="vb-card-sub">
                        top {ledger.length} of {stats?.modelCount ?? models.length}
                      </span>
                    </div>
                  </header>
                  <ChatMonoScroll className="vb-table-scroll">
                    <table className="vb-table">
                      <thead>
                        <tr>
                          <th>Model</th>
                          <th className="is-right">Req</th>
                          <th className="is-right">In</th>
                          <th className="is-right">Out</th>
                          <th className="is-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledger.map((row) => (
                          <tr key={row.id}>
                            <td title={row.id} style={{ maxWidth: 220 }}>
                              <div className="vb-table-name" style={{ fontFamily: "var(--vb-mono)", fontSize: 11.5 }}>
                                {row.id}
                              </div>
                            </td>
                            <td className="is-right">{formatBigCount(row.requests)}</td>
                            <td className="is-right">{formatBigCount(row.promptTokens)}</td>
                            <td className="is-right">{formatBigCount(row.completionTokens)}</td>
                            <td className="is-right" style={{ color: "var(--ink-950)", fontWeight: 500 }}>
                              {formatBigCount(row.totalTokens)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td>{formatBigCount(totals.requests)} requests</td>
                          <td />
                          <td className="is-right">{formatBigCount(totals.promptTokens)}</td>
                          <td className="is-right">{formatBigCount(totals.completionTokens)}</td>
                          <td className="is-right" style={{ color: "var(--ink-900)" }}>
                            {formatBigCount(totals.totalTokens)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </ChatMonoScroll>
                </section>

                <section className="vb-card" aria-label="Providers usage">
                  <header className="vb-card-head">
                    <div className="vb-card-titles">
                      <span className="vb-card-title">Providers</span>
                      <span className="vb-card-sub">{provs.length} active</span>
                    </div>
                  </header>
                  <ChatMonoScroll className="vb-table-scroll">
                    <ul className="pxu-plist">
                      {provs.map((p) => {
                        const meta = providers.find((x) => x.id === p.id);
                        const custom = Boolean(meta?.custom || meta?.isCustom);
                        const mag = digitMagnitude(p.totalTokens);
                        return (
                          <li key={p.id} className="pxu-prow">
                            <span className="pxu-picon" title={meta?.name || p.id}>
                              <ProviderIcon id={p.id} name={meta?.name || p.id} size={18} custom={custom} />
                            </span>
                            <span className="pxu-pname">
                              <span className="pxu-badge">
                                <b>{meta?.name || p.id}</b>
                                {custom ? <small>custom</small> : null}
                              </span>
                              <UsageBar pct={sharePct(mag, maxProviderMag)} color="var(--ink-700)" height={3} />
                            </span>
                            <span className="pxu-preq">{formatBigCount(p.requests)} req</span>
                            <span className="pxu-ptok" title={formatBigCount(p.totalTokens)}>
                              {formatBigCount(p.totalTokens)}
                            </span>
                          </li>
                        );
                      })}
                      {provs.length === 0 ? (
                        <li style={{ padding: 14 }}>
                          <div className="vb-empty">No provider traffic yet.</div>
                        </li>
                      ) : null}
                    </ul>
                  </ChatMonoScroll>
                </section>
              </div>
            </>
          )}
        </div>
      </ChatMonoScroll>
    </div>
  );
}
