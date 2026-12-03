import React, { useMemo, useState } from "react";
import { digitMagnitude, formatBigCount } from "./usageFormatters";

export type ProxyDailyRow = {
  date: string;
  requests: string;
  totalTokens: string;
  promptTokens?: string;
  completionTokens?: string;
  errorRequests?: string;
};

export type ProxyHourCell = {
  r: number;
  t: number;
  e: number;
};

export type ProxyHourlyDay = {
  date: string;
  hours: Record<string, ProxyHourCell>;
};

export type ProxyUsageEvent = {
  ts: number;
  model: string;
  providerId: string;
  tokens: number;
  promptTokens?: number;
  completionTokens?: number;
  stream?: boolean;
  error?: boolean;
};

export type ChartModelRow = {
  id: string;
  requests?: string;
  totalTokens?: string;
  promptTokens?: string;
  completionTokens?: string;
  errorRequests?: string;
};

function compactNum(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function localIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shortDate(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = Number(parts[1]) - 1;
  return `${months[m] || parts[1]} ${Number(parts[2])}`;
}

function weekdayShort(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()] || "";
}

/** Multi-stop luminous crimson/coral/ivory 3-face shading driven by normalized height (0..1). */
function isoColumnColors(t: number): { top: string; left: string; right: string; stroke: string; glow: boolean } {
  const k = Math.max(0, Math.min(1, t));
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * k);
  // Deep smoked garnet -> vivid crimson -> incandescent coral-rose
  const tr = lerp(164, 255);
  const tg = lerp(34, 118);
  const tb = lerp(58, 134);
  const lr = lerp(112, 226);
  const lg = lerp(20, 56);
  const lb = lerp(38, 82);
  const rr = lerp(70, 154);
  const rg = lerp(12, 28);
  const rb = lerp(24, 48);
  return {
    top: `rgb(${tr},${tg},${tb})`,
    left: `rgb(${lr},${lg},${lb})`,
    right: `rgb(${rr},${rg},${rb})`,
    stroke: `rgba(255,180,192,${(0.16 + k * 0.34).toFixed(2)})`,
    glow: k >= 0.72,
  };
}

/** Monotone cubic Bezier SVG path through (x, y) points — smooth without overshooting below baseline. */
function buildSmoothPath(pts: Array<{ x: number; y: number }>, baselineY: number): { line: string; area: string } {
  if (pts.length === 0) return { line: "", area: "" };
  if (pts.length === 1) {
    const p = pts[0];
    return {
      line: `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      area: `M ${p.x.toFixed(1)} ${baselineY.toFixed(1)} L ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${p.x.toFixed(1)} ${baselineY.toFixed(1)} Z`,
    };
  }
  const n = pts.length;
  const dxs: number[] = [];
  const dys: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = pts[i + 1].x - pts[i].x;
    const dy = pts[i + 1].y - pts[i].y;
    dxs.push(dx);
    dys.push(dy);
    slopes.push(dx === 0 ? 0 : dy / dx);
  }
  const tangents: number[] = [slopes[0]];
  for (let i = 1; i < n - 1; i += 1) {
    const m0 = slopes[i - 1];
    const m1 = slopes[i];
    if (m0 * m1 <= 0) {
      tangents.push(0);
    } else {
      tangents.push((m0 + m1) / 2);
    }
  }
  tangents.push(slopes[n - 2]);

  let line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const dx = dxs[i] / 3;
    const cp1x = p0.x + dx;
    const cp1y = Math.min(baselineY, p0.y + tangents[i] * dx);
    const cp2x = p1.x - dx;
    const cp2y = Math.min(baselineY, p1.y - tangents[i + 1] * dx);
    line += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  const first = pts[0];
  const last = pts[n - 1];
  const area = `${line} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
  return { line, area };
}

/* ═══════════════════════════════════════════════════════════════════════════
   1. ISOMETRIC 3D ACTIVITY LANDSCAPE
   ═══════════════════════════════════════════════════════════════════════════ */

type IsoCell = {
  key: string;
  col: number;
  row: number;
  label: string;
  sublabel: string;
  tokens: number;
  requests: number;
  errors: number;
};

export const IsometricActivityChart = React.memo(function IsometricActivityChart({
  daily,
  models,
  totalTokensStr,
  totalRequestsStr,
}: {
  daily: ProxyDailyRow[];
  models: ChartModelRow[];
  totalTokensStr?: string;
  totalRequestsStr?: string;
}) {
  const hasMultiDay = daily.length >= 2;
  const [mode, setMode] = useState<"daily" | "models">(() => (hasMultiDay ? "daily" : "models"));
  const effectiveMode = daily.length === 0 && models.length > 0 ? "models" : mode;
  const [hoverKey, setHoverKey] = useState<string | null>(null);

  const { cells, cols, rows, maxVal, activeCount } = useMemo(() => {
    const COLS = 16;
    const ROWS = 7;

    if (effectiveMode === "models" && models.length > 0) {
      const list: IsoCell[] = [];
      let max = 0;
      let active = 0;
      const totalSlots = COLS * ROWS;
      const sorted = [...models].slice(0, totalSlots);
      for (let c = 0; c < COLS; c += 1) {
        for (let r = 0; r < ROWS; r += 1) {
          list.push({
            key: `m-${c}-${r}`,
            col: c,
            row: r,
            label: "",
            sublabel: "",
            tokens: 0,
            requests: 0,
            errors: 0,
          });
        }
      }
      sorted.forEach((m, idx) => {
        const tok = digitMagnitude(m.totalTokens);
        const req = digitMagnitude(m.requests);
        const err = digitMagnitude(m.errorRequests);
        const col = 2 + ((idx * 3 + Math.floor(idx / 5)) % (COLS - 4));
        const row = 1 + ((idx * 2 + (idx % 3)) % (ROWS - 2));
        const slot = list[col * ROWS + row];
        if (slot) {
          slot.label = m.id;
          slot.sublabel = `${compactNum(req)} req`;
          slot.tokens += tok;
          slot.requests += req;
          slot.errors += err;
          if (slot.tokens > max) max = slot.tokens;
        }
      });
      for (const cell of list) {
        if (cell.tokens > 0 || cell.requests > 0) active += 1;
      }
      return { cells: list, cols: COLS, rows: ROWS, maxVal: max || 1, activeCount: active };
    }

    const byDate = new Map<string, ProxyDailyRow>();
    for (const d of daily) byDate.set(d.date, d);

    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const totalDays = COLS * ROWS;
    const start = new Date(today);
    start.setDate(today.getDate() - (totalDays - 1));

    const list: IsoCell[] = [];
    let max = 0;
    let active = 0;
    for (let i = 0; i < totalDays; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const iso = localIsoDate(d);
      const rowData = byDate.get(iso);
      const tokens = rowData ? digitMagnitude(rowData.totalTokens) : 0;
      const requests = rowData ? digitMagnitude(rowData.requests) : 0;
      const errors = rowData ? digitMagnitude(rowData.errorRequests) : 0;
      if (tokens > max) max = tokens;
      if (tokens > 0 || requests > 0) active += 1;
      list.push({
        key: iso,
        col: Math.floor(i / ROWS),
        row: i % ROWS,
        label: shortDate(iso),
        sublabel: weekdayShort(iso),
        tokens,
        requests,
        errors,
      });
    }
    return { cells: list, cols: COLS, rows: ROWS, maxVal: max || 1, activeCount: active };
  }, [daily, models, effectiveMode]);

  const hovered = useMemo(() => cells.find((c) => c.key === hoverKey) || null, [cells, hoverKey]);

  const tileW = 46;
  const tileH = 20;
  const gap = 0.88;
  const maxExtrude = 66;
  const svgW = 640;
  const svgH = 320;
  // Exact horizontal center: midpoint of (col - row) over col∈[0..cols-1], row∈[0..rows-1]
  const originX = svgW / 2 - ((cols - 1 - (rows - 1)) * (tileW / 2)) / 2;
  const originY = 78;

  const ordered = useMemo(() => [...cells].sort((a, b) => a.col + a.row - (b.col + b.row)), [cells]);

  return (
    <section className="vb-card pxu-chart-card" aria-label="Isometric 3D activity">
      <header className="vb-card-head">
        <div className="vb-card-titles">
          <span className="vb-card-title">Activity landscape</span>
          <span className="vb-card-sub">
            {formatBigCount(totalTokensStr)} tokens · {formatBigCount(totalRequestsStr)} req · {activeCount}{" "}
            {effectiveMode === "daily" ? "active days" : "active models"}
          </span>
        </div>
        <div className="vb-card-tools">
          <div className="vb-nav is-sm">
            <button
              type="button"
              className={`vb-nav-item ${effectiveMode === "daily" ? "is-active" : ""}`}
              onClick={() => setMode("daily")}
            >
              16w Daily
            </button>
            <button
              type="button"
              className={`vb-nav-item ${effectiveMode === "models" ? "is-active" : ""}`}
              onClick={() => setMode("models")}
            >
              Models 3D
            </button>
          </div>
        </div>
      </header>

      <div className="pxu-stage">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="pxu-iso-svg"
          role="img"
          aria-label="Isometric 3D token volume"
          onMouseLeave={() => setHoverKey(null)}
        >
          <defs>
            <radialGradient id="pxuIsoAuraA" cx="50%" cy="54%" r="48%">
              <stop offset="0%" stopColor="rgba(255, 64, 96, 0.18)" />
              <stop offset="55%" stopColor="rgba(164, 34, 68, 0.06)" />
              <stop offset="100%" stopColor="rgba(7, 7, 6, 0)" />
            </radialGradient>
            <radialGradient id="pxuIsoAuraB" cx="72%" cy="32%" r="36%">
              <stop offset="0%" stopColor="rgba(255, 148, 112, 0.08)" />
              <stop offset="100%" stopColor="rgba(7, 7, 6, 0)" />
            </radialGradient>
            <filter id="pxuPeakGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect x="0" y="0" width={svgW} height={svgH} fill="url(#pxuIsoAuraA)" />
          <rect x="0" y="0" width={svgW} height={svgH} fill="url(#pxuIsoAuraB)" />

          {ordered.map((cell) => {
            const cx = originX + (cell.col - cell.row) * (tileW / 2);
            const cy = originY + (cell.col + cell.row) * (tileH / 2);
            const hw = (tileW / 2) * gap;
            const hh = (tileH / 2) * gap;
            const isHover = hoverKey === cell.key;

            const hasVal = cell.tokens > 0 || cell.requests > 0;
            const norm = hasVal
              ? Math.max(0.08, Math.log10(1 + cell.tokens) / Math.log10(1 + maxVal))
              : 0;
            const h = hasVal ? Math.max(9, Math.round(norm * maxExtrude)) : 0;

            const topPts = `${cx},${cy - hh - h} ${cx + hw},${cy - h} ${cx},${cy + hh - h} ${cx - hw},${cy - h}`;

            if (!hasVal) {
              return (
                <polygon
                  key={cell.key}
                  points={topPts}
                  fill={isHover ? "#1c1c1b" : "#151514"}
                  stroke={isHover ? "#333332" : "#1c1c1b"}
                  strokeWidth="0.75"
                  onMouseEnter={() => setHoverKey(cell.key)}
                />
              );
            }

            const colors = isoColumnColors(norm);
            const leftPts = `${cx - hw},${cy - h} ${cx},${cy + hh - h} ${cx},${cy + hh} ${cx - hw},${cy}`;
            const rightPts = `${cx},${cy + hh - h} ${cx + hw},${cy - h} ${cx + hw},${cy} ${cx},${cy + hh}`;

            return (
              <g
                key={cell.key}
                className="pxu-iso-col"
                style={{ opacity: hoverKey && !isHover ? 0.62 : 1 }}
                filter={isHover || colors.glow ? "url(#pxuPeakGlow)" : undefined}
                onMouseEnter={() => setHoverKey(cell.key)}
              >
                <polygon points={leftPts} fill={colors.left} stroke={colors.stroke} strokeWidth="0.45" />
                <polygon points={rightPts} fill={colors.right} stroke={colors.stroke} strokeWidth="0.45" />
                <polygon
                  points={topPts}
                  fill={isHover ? "#ff9eab" : colors.top}
                  stroke={isHover ? "#f1f1f0" : colors.stroke}
                  strokeWidth={isHover ? "1.1" : "0.6"}
                />
              </g>
            );
          })}

          <text x={24} y={svgH - 12} className="pxu-svg-axis">
            {effectiveMode === "daily" ? "7 DAYS" : "GRID"}
          </text>
          <text x={svgW - 24} y={svgH - 12} textAnchor="end" className="pxu-svg-axis">
            {effectiveMode === "daily" ? "16 WEEKS →" : "MODELS →"}
          </text>
        </svg>

        {hovered && (hovered.label || hovered.tokens > 0) ? (
          <div className="pxu-hud">
            <div className="pxu-hud-head">
              <b>{hovered.label || hovered.key}</b>
              {hovered.sublabel ? <span>{hovered.sublabel}</span> : null}
            </div>
            <div className="pxu-hud-grid">
              <span>Tokens</span>
              <b>{compactNum(hovered.tokens)}</b>
              <span>Requests</span>
              <b>{hovered.requests.toLocaleString("en-US")}</b>
              {hovered.errors > 0 ? (
                <>
                  <span>Errors</span>
                  <b className="is-err">{hovered.errors}</b>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
});

/* ═══════════════════════════════════════════════════════════════════════════
   2. LUMINOUS TELEMETRY SPLINE + 24H PULSE (with integrated Token Split bar)
   ═══════════════════════════════════════════════════════════════════════════ */

type SplinePoint = {
  key: string;
  label: string;
  sub: string;
  value: number;
  tokens: number;
  requests: number;
  errors: number;
};

type SplineMetric = "tokens" | "requests" | "hourly";

const SPLINE_THEMES: Record<
  SplineMetric,
  { stroke: string; glow: string; fillTop: string; fillMid: string; dot: string }
> = {
  tokens: {
    stroke: "#bebebd",
    glow: "#9c9c9b",
    fillTop: "rgba(156, 156, 155, 0.34)",
    fillMid: "rgba(156, 156, 155, 0.07)",
    dot: "#e4e4e3",
  },
  requests: {
    stroke: "#bdbdbc",
    glow: "#80807f",
    fillTop: "rgba(128, 128, 127, 0.32)",
    fillMid: "rgba(128, 128, 127, 0.06)",
    dot: "#e2e2e1",
  },
  hourly: {
    stroke: "#fbbf24",
    glow: "#f59e0b",
    fillTop: "rgba(245, 158, 11, 0.30)",
    fillMid: "rgba(244, 63, 94, 0.07)",
    dot: "#fef3c7",
  },
};

export const TelemetrySplineChart = React.memo(function TelemetrySplineChart({
  daily,
  hourly,
  models,
  promptTokens,
  completionTokens,
  reasoningTokens,
  cacheReadTokens,
}: {
  daily: ProxyDailyRow[];
  hourly: ProxyHourlyDay[];
  models: ChartModelRow[];
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
}) {
  const [metric, setMetric] = useState<SplineMetric>("tokens");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const { points, maxVal, spanLabel } = useMemo(() => {
    if (metric === "hourly") {
      const buckets = Array.from({ length: 24 }, (_, hr) => ({
        key: `h-${hr}`,
        label: `${String(hr).padStart(2, "0")}:00`,
        sub: "24h aggregate",
        value: 0,
        tokens: 0,
        requests: 0,
        errors: 0,
      }));
      for (const day of hourly) {
        const hrs = day.hours || {};
        for (let hr = 0; hr < 24; hr += 1) {
          const cell = hrs[String(hr)] || hrs[String(hr).padStart(2, "0")];
          if (cell) {
            buckets[hr].tokens += Number(cell.t) || 0;
            buckets[hr].requests += Number(cell.r) || 0;
            buckets[hr].errors += Number(cell.e) || 0;
          }
        }
      }
      let max = 0;
      for (const b of buckets) {
        b.value = b.tokens > 0 ? b.tokens : b.requests;
        if (b.value > max) max = b.value;
      }
      return { points: buckets, maxVal: max || 1, spanLabel: "24-hour circadian pulse" };
    }

    // Build last 30 days series if daily data exists, else graceful top-models curve
    if (daily.length >= 2) {
      const byDate = new Map<string, ProxyDailyRow>();
      for (const d of daily) byDate.set(d.date, d);
      const DAYS = 30;
      const today = new Date();
      today.setHours(12, 0, 0, 0);
      const start = new Date(today);
      start.setDate(today.getDate() - (DAYS - 1));

      const list: SplinePoint[] = [];
      let max = 0;
      for (let i = 0; i < DAYS; i += 1) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        const iso = localIsoDate(d);
        const row = byDate.get(iso);
        const tokens = row ? digitMagnitude(row.totalTokens) : 0;
        const requests = row ? digitMagnitude(row.requests) : 0;
        const errors = row ? digitMagnitude(row.errorRequests) : 0;
        const value = metric === "tokens" ? tokens : requests;
        if (value > max) max = value;
        list.push({
          key: iso,
          label: shortDate(iso),
          sub: weekdayShort(iso),
          value,
          tokens,
          requests,
          errors,
        });
      }
      return { points: list, maxVal: max || 1, spanLabel: "Last 30 days" };
    }

    // Fallback when fewer than 2 daily rows exist: smooth distribution across top models
    const top = models.slice(0, 14);
    let max = 0;
    const list: SplinePoint[] = top.map((m) => {
      const tokens = digitMagnitude(m.totalTokens);
      const requests = digitMagnitude(m.requests);
      const errors = digitMagnitude(m.errorRequests);
      const value = metric === "tokens" ? tokens : requests;
      if (value > max) max = value;
      return {
        key: m.id,
        label: m.id.length > 16 ? `${m.id.slice(0, 15)}…` : m.id,
        sub: m.id,
        value,
        tokens,
        requests,
        errors,
      };
    });
    return { points: list, maxVal: max || 1, spanLabel: "Top models distribution" };
  }, [daily, hourly, models, metric]);

  const svgW = 640;
  const svgH = 258;
  const padL = 16;
  const padR = 48;
  const padT = 22;
  const padB = 26;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const baseY = padT + plotH;

  const coords = useMemo(() => {
    const n = points.length;
    if (n === 0) return [];
    return points.map((p, i) => {
      const x = n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW;
      const ratio = maxVal > 0 ? p.value / maxVal : 0;
      const y = baseY - ratio * plotH;
      return { x, y, point: p };
    });
  }, [points, maxVal, plotW, plotH, baseY]);

  const { line, area } = useMemo(() => buildSmoothPath(coords, baseY), [coords, baseY]);
  const theme = SPLINE_THEMES[metric];
  const active = hoverIdx != null && coords[hoverIdx] ? coords[hoverIdx] : null;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (coords.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * svgW;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < coords.length; i += 1) {
      const d = Math.abs(coords[i].x - relX);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  // Token composition footer math
  const tokenTotal = promptTokens + completionTokens;
  const pctIn = tokenTotal > 0 ? Math.round((promptTokens / tokenTotal) * 100) : 0;
  const pctOut = tokenTotal > 0 ? Math.max(0, 100 - pctIn) : 0;
  const pctReason = tokenTotal > 0 ? Math.round((reasoningTokens / tokenTotal) * 100) : 0;
  const pctCache = promptTokens > 0 ? Math.min(100, Math.round((cacheReadTokens / promptTokens) * 100)) : 0;

  // Pick 5 evenly spaced X labels
  const xTickIndices = useMemo(() => {
    const n = coords.length;
    if (n <= 6) return coords.map((_, i) => i);
    const steps = 5;
    const set = new Set<number>();
    for (let s = 0; s <= steps; s += 1) {
      set.add(Math.round((s / steps) * (n - 1)));
    }
    return [...set];
  }, [coords]);

  return (
    <section className="vb-card pxu-chart-card" aria-label="Traffic telemetry spline">
      <header className="vb-card-head">
        <div className="vb-card-titles">
          <span className="vb-card-title">Traffic telemetry</span>
          <span className="vb-card-sub">
            {spanLabel} · peak {compactNum(maxVal)} {metric === "requests" ? "req" : "tok"}
          </span>
        </div>
        <div className="vb-card-tools">
          <div className="vb-nav is-sm">
            <button
              type="button"
              className={`vb-nav-item ${metric === "tokens" ? "is-active" : ""}`}
              onClick={() => setMetric("tokens")}
            >
              Tokens
            </button>
            <button
              type="button"
              className={`vb-nav-item ${metric === "requests" ? "is-active" : ""}`}
              onClick={() => setMetric("requests")}
            >
              Requests
            </button>
            <button
              type="button"
              className={`vb-nav-item ${metric === "hourly" ? "is-active" : ""}`}
              onClick={() => setMetric("hourly")}
            >
              24h Pulse
            </button>
          </div>
        </div>
      </header>

      <div className="pxu-stage pxu-spline-stage">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="pxu-spline-svg"
          role="img"
          aria-label="Luminous telemetry curve"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={`pxuArea-${metric}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={theme.fillTop} />
              <stop offset="55%" stopColor={theme.fillMid} />
              <stop offset="100%" stopColor="rgba(7, 7, 6, 0)" />
            </linearGradient>
            <filter id="pxuLineGlow" x="-10%" y="-40%" width="120%" height="180%">
              <feGaussianBlur stdDeviation="4.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Horizontal hairline gridlines */}
          {[0, 0.5, 1].map((t) => {
            const y = baseY - t * plotH;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke={t === 0 ? "#212120" : "#161615"}
                  strokeDasharray={t === 0 ? undefined : "3 4"}
                  strokeWidth="1"
                />
                <text x={svgW - padR + 8} y={y + 3} className="pxu-svg-axis-dim">
                  {compactNum(maxVal * t)}
                </text>
              </g>
            );
          })}

          {/* Area fill + glowing double-pass spline */}
          {area ? <path d={area} fill={`url(#pxuArea-${metric})`} /> : null}
          {line ? (
            <>
              <path
                d={line}
                fill="none"
                stroke={theme.glow}
                strokeWidth="5"
                strokeLinecap="round"
                opacity="0.26"
                filter="url(#pxuLineGlow)"
              />
              <path
                d={line}
                fill="none"
                stroke={theme.stroke}
                strokeWidth="2"
                strokeLinecap="round"
              />
            </>
          ) : null}

          {/* X-axis ticks */}
          {xTickIndices.map((idx) => {
            const c = coords[idx];
            if (!c) return null;
            return (
              <text
                key={c.point.key}
                x={c.x}
                y={svgH - 8}
                textAnchor={idx === 0 ? "start" : idx === coords.length - 1 ? "end" : "middle"}
                className="pxu-svg-axis-dim"
              >
                {c.point.label}
              </text>
            );
          })}

          {/* Interactive crosshair + orbital node */}
          {active ? (
            <g>
              <line
                x1={active.x}
                y1={padT - 4}
                x2={active.x}
                y2={baseY}
                stroke={theme.stroke}
                strokeOpacity="0.45"
                strokeWidth="1"
                strokeDasharray="2 3"
              />
              <circle cx={active.x} cy={active.y} r="9" fill={theme.glow} opacity="0.2" />
              <circle cx={active.x} cy={active.y} r="4" fill="#141413" stroke={theme.dot} strokeWidth="2" />
            </g>
          ) : null}
        </svg>

        {active ? (
          <div className="pxu-hud">
            <div className="pxu-hud-head">
              <b>{active.point.label}</b>
              {active.point.sub ? <span>{active.point.sub}</span> : null}
            </div>
            <div className="pxu-hud-grid">
              <span>Tokens</span>
              <b>{compactNum(active.point.tokens)}</b>
              <span>Requests</span>
              <b>{active.point.requests.toLocaleString("en-US")}</b>
              {active.point.errors > 0 ? (
                <>
                  <span>Errors</span>
                  <b className="is-err">{active.point.errors}</b>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Integrated razor-thin Token Split bar — replaces redundant funnel/sparkline/transport cards */}
      <footer className="vb-card-foot pxu-split-foot">
        <div className="pxu-split-bar" aria-label="Token split">
          <i style={{ width: `${pctIn}%`, background: "#bebebd" }} title={`Input ${pctIn}%`} />
          <i style={{ width: `${pctOut}%`, background: "#fbbf24" }} title={`Output ${pctOut}%`} />
        </div>
        <div className="pxu-split-legend">
          <span>
            <b style={{ background: "#bebebd" }} />
            Input <em>{compactNum(promptTokens)}</em> ({pctIn}%)
          </span>
          <span>
            <b style={{ background: "#fbbf24" }} />
            Output <em>{compactNum(completionTokens)}</em> ({pctOut}%)
          </span>
          {reasoningTokens > 0 ? (
            <span>
              <b style={{ background: "#a0a09f" }} />
              Reasoning <em>{compactNum(reasoningTokens)}</em> ({pctReason}%)
            </span>
          ) : null}
          {cacheReadTokens > 0 ? (
            <span>
              <b style={{ background: "#bdbdbc" }} />
              Cache hit <em>{compactNum(cacheReadTokens)}</em> ({pctCache}%)
            </span>
          ) : null}
        </div>
      </footer>
    </section>
  );
});
