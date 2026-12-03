import React, { useEffect, useMemo, useRef, useState } from "react";

/**
 * Profile visualisations — one gray family, no accent colours.
 * Canvas pieces animate only while on screen (IntersectionObserver) at 60 fps.
 */

const SHADES = ["#ecebe6", "#c9c8c2", "#a2a19c", "#7d7c77", "#5b5a56", "#43423f", "#33332f"];
const shade = (i: number) => SHADES[Math.min(SHADES.length - 1, Math.max(0, i))];

export function fmtShortNum(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function useInView<T extends Element>(rootMargin = "160px") {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setInView(Boolean(entries[0]?.isIntersecting)), { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [rootMargin]);
  return [ref, inView] as const;
}

type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void;

/** Canvas sized to its parent (DPR aware); redraws every frame while `active`. */
function useCanvas(draw: DrawFn, active: boolean) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef<DrawFn>(draw);
  drawRef.current = draw;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    let w = 0;
    let h = 0;
    let raf = 0;
    const resize = () => {
      const p = canvas.parentElement;
      if (!p) return;
      const r = p.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(10, Math.round(r.width));
      h = Math.max(10, Math.round(r.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRef.current(ctx, w, h, performance.now() / 1000);
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
    resize();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      drawRef.current(ctx, w, h, now / 1000);
    };
    if (active && !reduce) raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [active]);
  return ref;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/* ───────────────────────── Hero: wireframe terrain ───────────────────────── */

/** Activity as a slowly turning wireframe landscape — every ridge is real data. */
export const WireTerrain: React.FC<{ values: number[]; cols?: number; height?: number; children?: React.ReactNode }> = ({
  values,
  cols = 26,
  height = 440,
  children,
}) => {
  const [wrapRef, inView] = useInView<HTMLDivElement>();
  const mesh = useMemo(() => {
    const NX = 72;
    const NZ = 32;
    const rows = Math.max(1, Math.ceil(values.length / cols));
    const max = Math.max(1, ...values);
    const g = (r: number, c: number) => Math.sqrt((values[Math.min(values.length - 1, r * cols + c)] || 0) / max);
    const hts = new Float32Array(NX * NZ);
    for (let j = 0; j < NZ; j += 1) {
      for (let i = 0; i < NX; i += 1) {
        const u = i / (NX - 1);
        const v = j / (NZ - 1);
        const gc = u * (cols - 1);
        const gr = v * (rows - 1);
        const c0 = Math.floor(gc);
        const r0 = Math.floor(gr);
        const c1 = Math.min(cols - 1, c0 + 1);
        const r1 = Math.min(rows - 1, r0 + 1);
        const fx = gc - c0;
        const fy = gr - r0;
        const s =
          values.length > 0
            ? g(r0, c0) * (1 - fx) * (1 - fy) + g(r0, c1) * fx * (1 - fy) + g(r1, c0) * (1 - fx) * fy + g(r1, c1) * fx * fy
            : 0;
        const fall = smooth(0, 0.2, u) * smooth(0, 0.2, 1 - u) * smooth(0, 0.28, v) * smooth(0, 0.28, 1 - v);
        const ridge = Math.sin(u * 9 + Math.sin(v * 4) * 1.5) * Math.cos(v * 6 - u * 3);
        hts[j * NX + i] = fall * (0.1 + 0.6 * s + 0.2 * ridge * ridge);
      }
    }
    const dust = Array.from({ length: 140 }, () => ({
      x: Math.random() - 0.5,
      y: Math.random() * 0.9,
      z: Math.random() - 0.5,
      a: 0.15 + Math.random() * 0.5,
    }));
    return { NX, NZ, hts, dust };
  }, [values, cols]);

  const canvasRef = useCanvas((ctx, w, h, t) => {
    const { NX, NZ, hts, dust } = mesh;
    ctx.clearRect(0, 0, w, h);
    const yaw = t * 0.1;
    const pitch = 0.8;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const size = Math.min(w * 0.95, h * 1.9);
    const W3 = size;
    const D3 = size * 0.6;
    const H3 = size * 0.42;
    const f = size * 1.6;
    const n = NX * NZ;
    const px = new Float32Array(n);
    const py = new Float32Array(n);
    const pz = new Float32Array(n);
    let zMin = Infinity;
    let zMax = -Infinity;
    const project = (x: number, y: number, z: number, k: number) => {
      const x1 = x * cy - z * sy;
      const z1 = x * sy + z * cy;
      const y2 = y * cp - z1 * sp;
      const z2 = y * sp + z1 * cp;
      const s = f / (f + z2 + size * 0.4);
      px[k] = w / 2 + x1 * s;
      py[k] = h * 0.58 + y2 * s;
      pz[k] = z2;
    };
    for (let j = 0; j < NZ; j += 1) {
      for (let i = 0; i < NX; i += 1) {
        const k = j * NX + i;
        project((i / (NX - 1) - 0.5) * W3, -hts[k] * H3, (j / (NZ - 1) - 0.5) * D3, k);
        if (pz[k] < zMin) zMin = pz[k];
        if (pz[k] > zMax) zMax = pz[k];
      }
    }
    const near = (k: number) => 1 - (pz[k] - zMin) / Math.max(1, zMax - zMin);

    ctx.lineWidth = 0.7;
    for (let j = 0; j < NZ; j += 1) {
      const mid = j * NX + (NX >> 1);
      ctx.strokeStyle = `rgba(225, 224, 219, ${(0.05 + 0.2 * near(mid)).toFixed(3)})`;
      ctx.beginPath();
      for (let i = 0; i < NX; i += 1) {
        const k = j * NX + i;
        if (i === 0) ctx.moveTo(px[k], py[k]);
        else ctx.lineTo(px[k], py[k]);
      }
      ctx.stroke();
    }
    for (let i = 0; i < NX; i += 2) {
      const mid = (NZ >> 1) * NX + i;
      ctx.strokeStyle = `rgba(225, 224, 219, ${(0.03 + 0.12 * near(mid)).toFixed(3)})`;
      ctx.beginPath();
      for (let j = 0; j < NZ; j += 1) {
        const k = j * NX + i;
        if (j === 0) ctx.moveTo(px[k], py[k]);
        else ctx.lineTo(px[k], py[k]);
      }
      ctx.stroke();
    }

    // scan line sweeping across the terrain lights the points it crosses
    const sweep = ((t * 0.14) % 1.4) - 0.2;
    for (let j = 0; j < NZ; j += 1) {
      for (let i = 0; i < NX; i += 1) {
        const k = j * NX + i;
        const ht = hts[k];
        if (ht < 0.06) continue;
        const u = i / (NX - 1);
        const hit = Math.abs(u - sweep) < 0.018;
        const a = hit ? 0.95 : (0.12 + 0.6 * ht) * (0.35 + 0.65 * near(k));
        const sz = hit ? 2.2 : 0.9 + ht * 1.6;
        ctx.fillStyle = `rgba(242, 242, 238, ${a.toFixed(3)})`;
        ctx.fillRect(px[k] - sz / 2, py[k] - sz / 2, sz, sz);
      }
    }

    // floating dust above the landscape
    for (let d = 0; d < dust.length; d += 1) {
      const p = dust[d];
      const x = p.x * W3;
      const z = p.z * D3;
      const y = -(p.y + 0.05 * Math.sin(t * 0.6 + d)) * H3 * 1.2;
      const x1 = x * cy - z * sy;
      const z1 = x * sy + z * cy;
      const y2 = y * cp - z1 * sp;
      const z2 = y * sp + z1 * cp;
      const s = f / (f + z2 + size * 0.4);
      ctx.fillStyle = `rgba(220, 219, 214, ${(p.a * 0.5).toFixed(3)})`;
      ctx.fillRect(w / 2 + x1 * s, h * 0.58 + y2 * s, 1.1, 1.1);
    }
  }, inView);

  return (
    <div ref={wrapRef} className="pd-terrain" style={{ height }}>
      <canvas ref={canvasRef} />
      {children}
    </div>
  );
};

/* ───────────────────────── Radial particle burst ───────────────────────── */

export const RadialBurst: React.FC<{
  segments: Array<{ label: string; value: number }>;
  height?: number;
  center?: React.ReactNode;
}> = ({ segments, height = 320, center }) => {
  const [wrapRef, inView] = useInView<HTMLDivElement>();
  const bounds = useMemo(() => {
    const total = segments.reduce((s, x) => s + x.value, 0);
    let acc = 0;
    return segments.map((s) => {
      const from = total > 0 ? acc / total : 0;
      acc += s.value;
      return { from, to: total > 0 ? acc / total : 0 };
    });
  }, [segments]);

  const canvasRef = useCanvas((ctx, w, h, t) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.47;
    const rings = 12;
    const TAU = Math.PI * 2;
    for (let k = 0; k < rings; k += 1) {
      const kr = k / (rings - 1);
      const rr = R * (0.34 + 0.66 * kr);
      const n = Math.floor((TAU * rr) / 6.5);
      const twist = k * 0.11 + t * 0.025 * (k % 2 ? 1 : -1);
      for (let j = 0; j < n; j += 1) {
        const frac = j / n;
        const a = frac * TAU + twist;
        const pos = (((a / TAU) % 1) + 1) % 1;
        let seg = -1;
        for (let s = 0; s < bounds.length; s += 1) {
          if (pos >= bounds[s].from && pos < bounds[s].to) {
            seg = s;
            if (pos - bounds[s].from < 0.006 || bounds[s].to - pos < 0.006) seg = -2;
            break;
          }
        }
        if (seg === -2) continue;
        const wave = 0.5 + 0.5 * Math.sin(t * 2.2 - k * 0.55 + Math.sin(a * 3) * 0.6);
        const base = seg < 0 ? 0.12 : Math.max(0.22, 0.95 - seg * 0.13);
        const alpha = base * (0.3 + 0.7 * wave) * (1 - 0.45 * kr);
        const sz = (2.4 - 1.5 * kr) * (0.65 + 0.35 * wave);
        ctx.fillStyle = `rgba(236, 235, 230, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a - Math.PI / 2) * rr, cy + Math.sin(a - Math.PI / 2) * rr, sz, 0, TAU);
        ctx.fill();
      }
    }
  }, inView);

  return (
    <div ref={wrapRef} className="pd-burst" style={{ height }}>
      <canvas ref={canvasRef} />
      <div className="pd-burst-center">{center}</div>
    </div>
  );
};

/* ───────────────────────── Dot matrix ───────────────────────── */

export const DotMatrix: React.FC<{ rows: Array<{ label: string; values: number[] }>; colLabels: string[] }> = ({
  rows,
  colLabels,
}) => {
  const cols = colLabels.length;
  const labelW = 92;
  const cell = 34;
  const rowH = 34;
  const W = labelW + cols * cell;
  const H = rows.length * rowH + 22;
  return (
    <svg className="pd-matrix" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
      {rows.map((row, r) => {
        const max = Math.max(1, ...row.values);
        const cy = r * rowH + rowH / 2;
        return (
          <g key={row.label}>
            <text x={0} y={cy + 4} className="pd-matrix-label">
              {row.label}
            </text>
            <line x1={labelW} x2={W - 6} y1={cy} y2={cy} className="pd-matrix-rail" />
            {row.values.map((v, c) => {
              const ratio = v / max;
              const isMax = v > 0 && v === max;
              const rad = v > 0 ? 2 + 11 * Math.sqrt(ratio) : 1.4;
              return (
                <circle
                  key={c}
                  cx={labelW + c * cell + cell / 2}
                  cy={cy}
                  r={rad}
                  className={isMax ? "pd-dot pd-dot-max" : "pd-dot"}
                  style={{ opacity: v > 0 ? 0.28 + 0.72 * ratio : 0.25, animationDelay: `${(c * 60 + r * 90) % 1400}ms` }}
                >
                  <title>{`${row.label} · ${colLabels[c]}: ${Math.round(v).toLocaleString("ru-RU")}`}</title>
                </circle>
              );
            })}
          </g>
        );
      })}
      {colLabels.map((l, c) =>
        c % 2 === 0 || c === cols - 1 ? (
          <text key={l + c} x={labelW + c * cell + cell / 2} y={H - 4} textAnchor="middle" className="pd-matrix-axis">
            {l}
          </text>
        ) : null
      )}
    </svg>
  );
};

/* ───────────────────────── Bar histogram ───────────────────────── */

export const BarHistogram: React.FC<{ values: number[]; labels: string[]; unit?: string; height?: number }> = ({
  values,
  labels,
  unit = "",
  height = 200,
}) => {
  const max = Math.max(1, ...values);
  return (
    <div className="pd-bars-wrap">
      <div className="pd-bars" style={{ height }}>
        {values.map((v, i) => (
          <div
            key={i}
            className={`pd-bar${v === max && v > 0 ? " is-max" : ""}`}
            style={{ height: `${Math.max(1.5, (v / max) * 100)}%`, animationDelay: `${i * 35}ms` }}
            title={`${labels[i]}: ${fmtShortNum(v)}${unit ? ` ${unit}` : ""}`}
          >
            {v === max && v > 0 ? <span className="pd-bar-peak">{fmtShortNum(v)}</span> : null}
          </div>
        ))}
      </div>
      <div className="pd-bars-axis">
        {labels.map((l, i) => (
          <span key={i}>{i % 2 === 0 || i === labels.length - 1 ? l : ""}</span>
        ))}
      </div>
    </div>
  );
};

/* ───────────────────────── Flow bands (sankey) ───────────────────────── */

export const FlowBands: React.FC<{ nodes: Array<{ name: string; input: number; output: number }> }> = ({ nodes }) => {
  const W = 680;
  const H = 300;
  const gap = 10;
  const x0 = 150;
  const x1 = W - 120;
  const total = nodes.reduce((s, n) => s + n.input + n.output, 0);
  if (!nodes.length || total <= 0) return <div className="pd-empty">Пока нет данных о токенах по провайдерам</div>;
  const kL = (H - gap * (nodes.length - 1)) / total;
  const rGap = 26;
  const kR = (H - rGap) / total;
  const inTot = nodes.reduce((s, n) => s + n.input, 0);
  let yL = 0;
  let inCur = 0;
  let outCur = inTot * kR + rGap;
  const band = (ax: number, ay0: number, ay1: number, bx: number, by0: number, by1: number) => {
    const mx = (ax + bx) / 2;
    return `M${ax},${ay0} C${mx},${ay0} ${mx},${by0} ${bx},${by0} L${bx},${by1} C${mx},${by1} ${mx},${ay1} ${ax},${ay1} Z`;
  };
  const els: React.ReactNode[] = [];
  nodes.forEach((n, i) => {
    const hIn = n.input * kL;
    const hOut = n.output * kL;
    const op = Math.max(0.18, 0.62 - i * 0.07);
    els.push(
      <g key={n.name} className="pd-flow-node" style={{ animationDelay: `${i * 80}ms` }}>
        <path d={band(x0, yL, yL + hIn, x1, inCur, inCur + n.input * kR)} fill={shade(i)} opacity={op} />
        <path d={band(x0, yL + hIn, yL + hIn + hOut, x1, outCur, outCur + n.output * kR)} fill={shade(i)} opacity={op * 0.6} />
        <rect x={x0 - 6} y={yL} width={6} height={Math.max(2, hIn + hOut)} fill={shade(i)} />
        <text x={x0 - 14} y={yL + (hIn + hOut) / 2 + 4} textAnchor="end" className="pd-flow-label">
          {n.name}
        </text>
      </g>
    );
    yL += hIn + hOut + gap;
    inCur += n.input * kR;
    outCur += n.output * kR;
  });
  const inH = inTot * kR;
  return (
    <svg className="pd-flow" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
      {els}
      <rect x={x1} y={0} width={6} height={inH} fill="#ecebe6" />
      <rect x={x1} y={inH + rGap} width={6} height={H - inH - rGap} fill="#7d7c77" />
      <text x={x1 + 14} y={Math.max(14, inH / 2)} className="pd-flow-label is-strong">
        Input
      </text>
      <text x={x1 + 14} y={Math.max(14, inH / 2) + 16} className="pd-flow-value">
        {fmtShortNum(inTot)}
      </text>
      <text x={x1 + 14} y={inH + rGap + (H - inH - rGap) / 2} className="pd-flow-label is-strong">
        Output
      </text>
      <text x={x1 + 14} y={inH + rGap + (H - inH - rGap) / 2 + 16} className="pd-flow-value">
        {fmtShortNum(total - inTot)}
      </text>
    </svg>
  );
};

/* ───────────────────────── Mosaic (squarified treemap) ───────────────────────── */

type Rect = { x: number; y: number; w: number; h: number };
function squarify<T extends { value: number }>(data: T[], rect: Rect): Array<T & Rect> {
  const out: Array<T & Rect> = [];
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const scale = (rect.w * rect.h) / total;
  let items = data.map((d) => ({ d, a: d.value * scale })).filter((i) => i.a > 0);
  let { x, y, w, h } = rect;
  while (items.length) {
    const short = Math.max(0.0001, Math.min(w, h));
    let row: typeof items = [];
    let best = Infinity;
    for (const it of items) {
      const test = [...row, it];
      const s = test.reduce((a, b) => a + b.a, 0);
      const mx = Math.max(...test.map((q) => q.a));
      const mn = Math.min(...test.map((q) => q.a));
      const worst = Math.max((short * short * mx) / (s * s), (s * s) / (short * short * mn));
      if (worst <= best) {
        row = test;
        best = worst;
      } else break;
    }
    const s = row.reduce((a, b) => a + b.a, 0);
    if (w >= h) {
      const cw = s / Math.max(0.0001, h);
      let cy = y;
      for (const it of row) {
        const ch = it.a / cw;
        out.push({ ...it.d, x, y: cy, w: cw, h: ch });
        cy += ch;
      }
      x += cw;
      w -= cw;
    } else {
      const rh = s / Math.max(0.0001, w);
      let cx = x;
      for (const it of row) {
        const cw = it.a / rh;
        out.push({ ...it.d, x: cx, y, w: cw, h: rh });
        cx += cw;
      }
      y += rh;
      h -= rh;
    }
    items = items.slice(row.length);
  }
  return out;
}

export const Mosaic: React.FC<{ items: Array<{ name: string; value: number; sub?: string }>; height?: number }> = ({
  items,
  height = 300,
}) => {
  const tiles = useMemo(
    () => squarify(items.filter((i) => i.value > 0).map((i, idx) => ({ ...i, idx })), { x: 0, y: 0, w: 100, h: 100 }),
    [items]
  );
  if (!tiles.length) return <div className="pd-empty">Пока нет данных по моделям</div>;
  return (
    <div className="pd-mosaic" style={{ height }}>
      {tiles.map((t) => (
        <div
          key={t.name}
          className={`pd-tile${t.idx === 0 ? " is-lead" : ""}`}
          style={{
            left: `${t.x}%`,
            top: `${t.y}%`,
            width: `${t.w}%`,
            height: `${t.h}%`,
            background: shade(t.idx === 0 ? 0 : Math.min(6, t.idx + 1)),
            animationDelay: `${t.idx * 50}ms`,
          }}
          title={`${t.name}: ${fmtShortNum(t.value)}`}
        >
          <span className="pd-tile-chip">{fmtShortNum(t.value)}</span>
          {t.w > 14 && t.h > 16 ? <span className="pd-tile-name">{t.name}</span> : null}
          {t.sub && t.w > 18 && t.h > 26 ? <span className="pd-tile-sub">{t.sub}</span> : null}
        </div>
      ))}
    </div>
  );
};

/* ───────────────────────── Bubble pack ───────────────────────── */

export const BubblePack: React.FC<{ items: Array<{ name: string; count: number; errors?: number }>; max?: number }> = ({
  items,
  max = 18,
}) => {
  const packed = useMemo(() => {
    const data = items.filter((i) => i.count > 0).slice(0, max);
    const top = Math.max(1, ...data.map((d) => d.count));
    const placed: Array<{ x: number; y: number; r: number; name: string; count: number; errors: number; rank: number }> = [];
    data.forEach((d, idx) => {
      const r = 16 + 48 * Math.sqrt(d.count / top);
      if (!placed.length) {
        placed.push({ x: 0, y: 0, r, name: d.name, count: d.count, errors: d.errors || 0, rank: idx });
        return;
      }
      let best: { x: number; y: number } | null = null;
      let bestD = Infinity;
      for (const p of placed) {
        for (let k = 0; k < 36; k += 1) {
          const a = (k / 36) * Math.PI * 2;
          const x = p.x + Math.cos(a) * (p.r + r + 4);
          const y = p.y + Math.sin(a) * (p.r + r + 4);
          if (placed.some((q) => Math.hypot(q.x - x, q.y - y) < q.r + r + 3)) continue;
          const dd = Math.hypot(x, y * 1.4);
          if (dd < bestD) {
            bestD = dd;
            best = { x, y };
          }
        }
      }
      const pos = best || { x: 0, y: 0 };
      placed.push({ x: pos.x, y: pos.y, r, name: d.name, count: d.count, errors: d.errors || 0, rank: idx });
    });
    if (!placed.length) return { list: placed, vb: "0 0 100 100" };
    const minX = Math.min(...placed.map((c) => c.x - c.r)) - 8;
    const maxX = Math.max(...placed.map((c) => c.x + c.r)) + 8;
    const minY = Math.min(...placed.map((c) => c.y - c.r)) - 8;
    const maxY = Math.max(...placed.map((c) => c.y + c.r)) + 8;
    return { list: placed, vb: `${minX} ${minY} ${maxX - minX} ${maxY - minY}` };
  }, [items, max]);
  if (!packed.list.length) return <div className="pd-empty">Туллы ещё не вызывались</div>;
  return (
    <svg className="pd-bubbles" viewBox={packed.vb} preserveAspectRatio="xMidYMid meet">
      {packed.list.map((c) => {
        const light = c.rank < 2;
        return (
          <g key={c.name} className="pd-bubble" style={{ animationDelay: `${(c.rank * 370) % 3000}ms` }}>
            <circle cx={c.x} cy={c.y} r={c.r} fill={shade(c.rank === 0 ? 0 : Math.min(6, c.rank))} />
            {c.errors > 0 ? (
              <circle cx={c.x} cy={c.y} r={c.r + 3} fill="none" className="pd-bubble-err">
                <title>{`${c.errors} ошибок`}</title>
              </circle>
            ) : null}
            <text x={c.x} y={c.y + (c.r > 30 ? -2 : 4)} textAnchor="middle" className={`pd-bubble-num${light ? " is-dark" : ""}`}>
              {fmtShortNum(c.count)}
            </text>
            {c.r > 30 ? (
              <text x={c.x} y={c.y + 13} textAnchor="middle" className={`pd-bubble-name${light ? " is-dark" : ""}`}>
                {c.name.length > 14 ? `${c.name.slice(0, 13)}…` : c.name}
              </text>
            ) : null}
            <title>{`${c.name}: ${c.count.toLocaleString("ru-RU")}`}</title>
          </g>
        );
      })}
    </svg>
  );
};

/* ───────────────────────── 24h clock ───────────────────────── */

export const HourClock: React.FC<{ hourly: number[] }> = ({ hourly }) => {
  const S = 240;
  const c = S / 2;
  const inner = 46;
  const outer = 108;
  const max = Math.max(1, ...hourly);
  let peak = 0;
  hourly.forEach((v, i) => {
    if (v > hourly[peak]) peak = i;
  });
  return (
    <svg className="pd-clock" viewBox={`0 0 ${S} ${S}`}>
      <circle cx={c} cy={c} r={inner - 8} className="pd-clock-ring" />
      <circle cx={c} cy={c} r={outer} className="pd-clock-ring is-faint" />
      {hourly.map((v, h) => {
        const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
        const len = (outer - inner) * (v / max);
        const isPeak = h === peak && v > 0;
        return (
          <line
            key={h}
            x1={c + Math.cos(a) * inner}
            y1={c + Math.sin(a) * inner}
            x2={c + Math.cos(a) * (inner + Math.max(2, len))}
            y2={c + Math.sin(a) * (inner + Math.max(2, len))}
            className={isPeak ? "pd-clock-bar is-peak" : "pd-clock-bar"}
            style={{ opacity: v > 0 ? 0.35 + 0.65 * (v / max) : 0.18, animationDelay: `${h * 25}ms` }}
          >
            <title>{`${String(h).padStart(2, "0")}:00 — ${v}`}</title>
          </line>
        );
      })}
      {[0, 6, 12, 18].map((h) => {
        const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
        return (
          <text key={h} x={c + Math.cos(a) * (outer + 10)} y={c + Math.sin(a) * (outer + 10) + 3} textAnchor="middle" className="pd-clock-tick">
            {String(h).padStart(2, "0")}
          </text>
        );
      })}
      <text x={c} y={c - 2} textAnchor="middle" className="pd-clock-peak">
        {`${String(peak).padStart(2, "0")}:00`}
      </text>
      <text x={c} y={c + 13} textAnchor="middle" className="pd-clock-cap">
        пик
      </text>
    </svg>
  );
};

/* ───────────────────────── Segmented bars ───────────────────────── */

export const SegBars: React.FC<{ items: Array<{ key: string; label: React.ReactNode; value: number }>; segments?: number }> = ({
  items,
  segments = 28,
}) => {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <div className="pd-empty">Нет данных</div>;
  return (
    <div className="pd-segbars">
      {items.map((it, idx) => {
        const on = Math.max(it.value > 0 ? 1 : 0, Math.round((it.value / max) * segments));
        return (
          <div key={it.key} className="pd-segrow">
            <div className="pd-seglabel">{it.label}</div>
            <div className="pd-segtrack">
              {Array.from({ length: segments }, (_, s) => (
                <span
                  key={s}
                  className={`pd-seg${s < on ? " is-on" : ""}${s === on - 1 ? " is-head" : ""}`}
                  style={s < on ? { animationDelay: `${idx * 60 + s * 12}ms` } : undefined}
                />
              ))}
            </div>
            <div className="pd-segval">{fmtShortNum(it.value)}</div>
          </div>
        );
      })}
    </div>
  );
};

/* ───────────────────────── Year dots ───────────────────────── */

export const YearDots: React.FC<{ days: Array<{ key: string; count: number }> }> = ({ days }) => {
  const weeks = Math.ceil(days.length / 7);
  const cell = 15;
  const W = weeks * cell;
  const H = 7 * cell;
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <svg className="pd-yeardots" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
      {days.map((d, i) => {
        const col = Math.floor(i / 7);
        const row = i % 7;
        const r = d.count / max;
        return (
          <rect
            key={d.key}
            x={col * cell + 2}
            y={row * cell + 2}
            width={cell - 4}
            height={cell - 4}
            rx={1.5}
            className={d.count > 0 ? "pd-yd is-on" : "pd-yd"}
            style={d.count > 0 ? { opacity: 0.25 + 0.75 * r } : undefined}
          >
            <title>{`${d.key}: ${d.count}`}</title>
          </rect>
        );
      })}
    </svg>
  );
};
