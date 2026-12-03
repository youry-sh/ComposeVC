import React, { useState } from "react";

function fmtShort(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

/** Smooth cubic Bezier area/line chart with optional secondary series & hover inspection */
export const SmoothAreaChart: React.FC<{
  primary: number[];
  secondary?: number[];
  labels: string[];
  primaryLabel?: string;
  secondaryLabel?: string;
  height?: number;
  unit?: string;
}> = ({
  primary,
  secondary,
  labels,
  primaryLabel = "Основная",
  secondaryLabel = "Доп.",
  height = 220,
  unit = "",
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 820;
  const padL = 42;
  const padR = 18;
  const padT = 22;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const allVals = [...primary, ...(secondary || [])];
  const maxVal = Math.max(1, ...allVals);

  const toPoints = (arr: number[]) =>
    arr.map((v, i) => ({
      x: padL + (i / Math.max(1, arr.length - 1)) * innerW,
      y: padT + innerH - (v / maxVal) * innerH,
      v,
    }));

  const buildSmoothPath = (pts: Array<{ x: number; y: number }>) => {
    if (pts.length === 0) return "";
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i += 1) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = (p0.x + p1.x) * 0.5;
      d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    return d;
  };

  const pPts = toPoints(primary);
  const sPts = secondary ? toPoints(secondary) : null;
  const pLine = buildSmoothPath(pPts);
  const pArea =
    pPts.length > 0
      ? `${pLine} L ${pPts[pPts.length - 1].x.toFixed(1)} ${padT + innerH} L ${pPts[0].x.toFixed(1)} ${padT + innerH} Z`
      : "";
  const sLine = sPts ? buildSmoothPath(sPts) : "";

  const uid = React.useId().replace(/:/g, "");

  return (
    <div className="ph-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="ph-wave-svg"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={`grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
            <stop offset="70%" stopColor="rgba(255,255,255,0.06)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0.0)" />
          </linearGradient>
          <filter id={`glow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Horizontal gridlines + Y labels */}
        {[0, 0.25, 0.5, 0.75, 1].map((r) => {
          const y = padT + innerH - r * innerH;
          const val = maxVal * r;
          return (
            <g key={r}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke={r === 0 ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.06)"}
                strokeDasharray={r === 0 ? undefined : "3 5"}
              />
              <text x={padL - 7} y={y + 3} textAnchor="end" className="ph-wave-axis">
                {fmtShort(val)}
              </text>
            </g>
          );
        })}

        {/* Area & curves */}
        {pArea && <path d={pArea} fill={`url(#grad-${uid})`} />}
        {sLine && (
          <path
            d={sLine}
            fill="none"
            stroke="rgba(255,255,255,0.45)"
            strokeWidth="1.4"
            strokeDasharray="4 4"
          />
        )}
        {pLine && (
          <path
            d={pLine}
            fill="none"
            stroke="#f1f1f0"
            strokeWidth="2.1"
            filter={`url(#glow-${uid})`}
          />
        )}

        {/* Hover vertical guide & points */}
        {hoverIdx !== null && pPts[hoverIdx] && (
          <line
            x1={pPts[hoverIdx].x}
            y1={padT}
            x2={pPts[hoverIdx].x}
            y2={padT + innerH}
            stroke="rgba(255,255,255,0.28)"
            strokeDasharray="2 3"
          />
        )}

        {pPts.map((p, i) => {
          const isHov = hoverIdx === i;
          return (
            <g key={i}>
              {(p.v > 0 || isHov) && (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isHov ? 4.5 : 2.5}
                  fill="#f1f1f0"
                  stroke="#141413"
                  strokeWidth="1.2"
                />
              )}
              {sPts && sPts[i] && (sPts[i].v > 0 || isHov) && (
                <circle
                  cx={sPts[i].x}
                  cy={sPts[i].y}
                  r={isHov ? 3.5 : 2}
                  fill="rgba(255,255,255,0.65)"
                  stroke="#141413"
                  strokeWidth="1"
                />
              )}
              {(i % Math.max(1, Math.floor(pPts.length / 7)) === 0 || i === pPts.length - 1) && (
                <text x={p.x} y={height - 6} textAnchor="middle" className="ph-wave-axis">
                  {labels[i] || ""}
                </text>
              )}
              <rect
                x={p.x - innerW / Math.max(2, pPts.length * 2)}
                y={padT}
                width={innerW / Math.max(1, pPts.length)}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
              />
            </g>
          );
        })}
      </svg>

      {hoverIdx !== null && pPts[hoverIdx] && (
        <div className="ph-chart-tooltip">
          <span className="ph-mono text-white/60">{labels[hoverIdx]}</span>
          <span className="ph-mono text-white font-semibold">
            {primaryLabel}: {fmtShort(pPts[hoverIdx].v)}
            {unit ? ` ${unit}` : ""}
          </span>
          {sPts && sPts[hoverIdx] && (
            <span className="ph-mono text-white/70">
              {secondaryLabel}: {fmtShort(sPts[hoverIdx].v)}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

/** Vertical monochrome histogram (ideal for hourly / top-10 tools / commands) */
export const VerticalBarHistogram: React.FC<{
  items: Array<{ label: string; value: number }>;
  height?: number;
}> = ({ items, height = 185 }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 720;
  const padX = 16;
  const padT = 18;
  const padB = 34;
  const innerW = width - padX * 2;
  const innerH = height - padT - padB;
  const maxVal = Math.max(1, ...items.map((x) => x.value));
  const step = innerW / Math.max(1, items.length);
  const barW = Math.min(34, Math.max(6, step * 0.62));
  const uid = React.useId().replace(/:/g, "");

  return (
    <div className="ph-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="ph-wave-svg"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={`bar-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f1f1f0" />
            <stop offset="100%" stopColor="rgba(255,255,255,0.22)" />
          </linearGradient>
        </defs>

        {[0.5, 1].map((r) => {
          const y = padT + innerH - r * innerH;
          return (
            <line
              key={r}
              x1={padX}
              y1={y}
              x2={width - padX}
              y2={y}
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="3 5"
            />
          );
        })}

        {items.map((item, idx) => {
          const h = item.value > 0 ? Math.max(3, (item.value / maxVal) * innerH) : 2;
          const x = padX + idx * step + (step - barW) * 0.5;
          const y = padT + innerH - h;
          const isHov = hoverIdx === idx;
          const shortLbl =
            item.label.length > 9 ? `${item.label.slice(0, 8)}…` : item.label;

          return (
            <g key={idx} onMouseEnter={() => setHoverIdx(idx)} style={{ cursor: "pointer" }}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={h}
                rx="3"
                fill={isHov ? "#f1f1f0" : item.value > 0 ? `url(#bar-${uid})` : "rgba(255,255,255,0.08)"}
                opacity={hoverIdx !== null && !isHov ? 0.5 : 1}
              />
              {isHov && (
                <text
                  x={x + barW * 0.5}
                  y={Math.max(11, y - 5)}
                  textAnchor="middle"
                  className="ph-wave-axis"
                  style={{ fill: "#f1f1f0", fontWeight: 700 }}
                >
                  {fmtShort(item.value)}
                </text>
              )}
              {(items.length <= 14 || idx % 2 === 0) && (
                <text
                  x={x + barW * 0.5}
                  y={height - 10}
                  textAnchor="middle"
                  className="ph-wave-axis"
                >
                  {shortLbl}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/** Monochrome Donut Ring Chart */
export const DonutRingChart: React.FC<{
  slices: Array<{ label: string; value: number }>;
  centerTitle: string;
  centerSub: string;
}> = ({ slices, centerTitle, centerSub }) => {
  const total = Math.max(
    1,
    slices.reduce((s, x) => s + Math.max(0, x.value), 0)
  );
  const grays = ["#f1f1f0", "#d1d1d0", "#a2a2a1", "#727271", "#535352", "#3a3a39"];
  const r = 56;
  const cx = 74;
  const cy = 74;
  const circ = 2 * Math.PI * r;
  let offsetAcc = 0;

  return (
    <div className="ph-donut-wrap">
      <svg viewBox="0 0 148 148" className="ph-donut-svg">
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="14" />
        {slices.map((s, idx) => {
          const frac = Math.max(0, s.value) / total;
          const dash = frac * circ;
          const dashOffset = -offsetAcc;
          offsetAcc += dash;
          if (dash <= 0.5) return null;
          return (
            <circle
              key={s.label}
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={grays[idx % grays.length]}
              strokeWidth="14"
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={dashOffset}
              transform={`rotate(-90 ${cx} ${cy})`}
            />
          );
        })}
        <text x={cx} y={cy - 2} textAnchor="middle" className="ph-donut-val">
          {centerTitle}
        </text>
        <text x={cx} y={cy + 14} textAnchor="middle" className="ph-donut-sub">
          {centerSub}
        </text>
      </svg>

      <div className="ph-donut-legend">
        {slices.slice(0, 6).map((s, idx) => (
          <div key={s.label} className="ph-donut-row">
            <span className="ph-donut-swatch" style={{ background: grays[idx % grays.length] }} />
            <span className="truncate flex-1 text-white/80">{s.label}</span>
            <span className="ph-mono text-white/90">{fmtShort(s.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

/** 5-Axis Spider / Radar Balance Chart */
export const RadarBalanceChart: React.FC<{
  axes: Array<{ label: string; value: number }>;
}> = ({ axes }) => {
  const cx = 130;
  const cy = 112;
  const maxR = 72;
  const maxVal = Math.max(1, ...axes.map((a) => a.value));
  const count = Math.max(3, axes.length);

  const pt = (idx: number, r: number) => {
    const a = -Math.PI / 2 + (idx / count) * Math.PI * 2;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  };

  const polyPts = axes
    .map((ax, i) => {
      const r = Math.max(8, (ax.value / maxVal) * maxR);
      const p = pt(i, r);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox="0 0 260 225" className="ph-radar-svg">
      {[0.33, 0.66, 1].map((lvl) => {
        const ring = axes
          .map((_, i) => {
            const p = pt(i, maxR * lvl);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(" ");
        return (
          <polygon
            key={lvl}
            points={ring}
            fill="none"
            stroke="rgba(255,255,255,0.09)"
            strokeDasharray={lvl < 1 ? "2 3" : undefined}
          />
        );
      })}
      {axes.map((ax, i) => {
        const outer = pt(i, maxR);
        const lbl = pt(i, maxR + 18);
        return (
          <g key={ax.label}>
            <line x1={cx} y1={cy} x2={outer.x} y2={outer.y} stroke="rgba(255,255,255,0.1)" />
            <text x={lbl.x} y={lbl.y + 3} textAnchor="middle" className="ph-wave-axis">
              {ax.label}
            </text>
          </g>
        );
      })}
      <polygon
        points={polyPts}
        fill="rgba(255,255,255,0.18)"
        stroke="#f1f1f0"
        strokeWidth="1.6"
      />
    </svg>
  );
};
