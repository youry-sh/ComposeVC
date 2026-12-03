/* ═══════════════════════════════════════════════════════════════════════════
   CELESTIAL NETWORK — the Hub tabs sit on one straight rail in the sky above the
   hands, evenly spaced, in shortcut order. Every live tab hangs on a quiet string
   of halftone squares; all strings of a hand rise from its index fingertip and fan
   out to their tabs. The reserved places just wait on the rail. Strings stay faint
   at rest and only light up for the tab in focus.
   Pure geometry + canvas drawing; the HTML tabs sit on top (HubConstellation).
   ═══════════════════════════════════════════════════════════════════════════ */

import type { AppModeId } from "../../modes/modeRegistry";
import type { RunningModes } from "./modeStatus";

/** Innermost halftone square of one grid row — the hand's silhouette facing the centre. */
export type ContourPoint = { x: number; y: number; size: number };

export type StarSlot = {
  key: string;
  side: 0 | 1;
  /** The tab node on the rail. */
  x: number;
  y: number;
  /** The index fingertip its string rises from; null for a reserved place. */
  tip: { x: number; y: number } | null;
  /** null = an empty place reserved for a future tab. */
  modeId: AppModeId | null;
};

type Dust = { x: number; y: number; r: number; base: number; speed: number; phase: number };

/** Slots are ordered left → right along the rail. */
export type StarNetwork = { slots: StarSlot[]; dust: Dust[] };

/** Places kept free for future tabs, on top of the current modes. */
export const FREE_SLOTS = 4;

const TIP_CLEARANCE = 40; // fingertips must sit this far below the rail
const BOTTOM_CLEARANCE = 40;
const NODE_R = 12; // strings tie to the bottom of the glyph node
const STAR_RGB = "214, 222, 255";

/** Height of the rail: low enough for the name tags above it to clear the top bar. */
function railY(height: number): number {
  return Math.max(118, height * 0.16);
}

/** The index fingertip: the point of the hand reaching furthest toward the centre. */
function indexFingertip(contour: ContourPoint[], side: 0 | 1, width: number, height: number): { x: number; y: number } {
  const inner = (p: ContourPoint) => (side === 0 ? p.x : width - p.x);
  const minY = railY(height) + TIP_CLEARANCE;
  const pts = contour.filter((p) => p.y > minY && p.y < height - BOTTOM_CLEARANCE);
  if (!pts.length) return { x: side === 0 ? width * 0.36 : width * 0.64, y: height * 0.6 };
  const best = pts.reduce((a, b) => (inner(b) > inner(a) ? b : a));
  return { x: best.x, y: best.y };
}

export function buildStarNetwork(
  contours: [ContourPoint[], ContourPoint[]],
  width: number,
  height: number,
  modes: readonly AppModeId[]
): StarNetwork {
  const total = modes.length + FREE_SLOTS;
  const y = railY(height);
  const lo = width * 0.06;
  const step = (width * 0.88) / total;
  const xs = Array.from({ length: total }, (_, i) => lo + step * (i + 0.5));
  // The modes sit together in the middle of the rail, in shortcut order; reserved places flank them.
  const lead = Math.floor(FREE_SLOTS / 2);
  const mid = width / 2;
  const sideOf = (x: number): 0 | 1 => (x < mid + step * 0.25 ? 0 : 1); // centre tab → robot hand

  const tips = [indexFingertip(contours[0], 0, width, height), indexFingertip(contours[1], 1, width, height)];

  const slots: StarSlot[] = xs.map((x, i) => {
    const m = i - lead;
    if (m >= 0 && m < modes.length) {
      const side = sideOf(x);
      return { key: modes[m], side, x, y, tip: tips[side], modeId: modes[m] };
    }
    return { key: `free-${i}`, side: x < mid ? 0 : 1, x, y, tip: null, modeId: null };
  });

  const dust: Dust[] = Array.from({ length: Math.round((width * height) / 9000) }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    r: 0.4 + Math.random() * 0.9,
    base: 0.08 + Math.random() * 0.32,
    speed: 0.6 + Math.random() * 1.8,
    phase: Math.random() * Math.PI * 2,
  }));

  return { slots, dust };
}

type Frame = {
  t: number;
  /** Size of one halftone cell — the strings are made of squares of this scale. */
  cell: number;
  hover: AppModeId | null;
  running: RunningModes;
};

type Pt = [number, number];

function cubicAt(p0: Pt, c1: Pt, c2: Pt, p1: Pt, p: number): Pt {
  const r = 1 - p;
  const a = r * r * r;
  const b = 3 * r * r * p;
  const c = 3 * r * p * p;
  const d = p * p * p;
  return [a * p0[0] + b * c1[0] + c * c2[0] + d * p1[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p1[1]];
}

function spark(ctx: CanvasRenderingContext2D, [x, y]: Pt, a: number, size: number) {
  ctx.fillStyle = `rgba(${STAR_RGB}, ${(a * 0.22).toFixed(3)})`;
  ctx.fillRect(x - size * 1.6, y - size * 1.6, size * 3.2, size * 3.2);
  ctx.fillStyle = `rgba(246, 248, 255, ${a.toFixed(3)})`;
  ctx.fillRect(x - size * 0.5, y - size * 0.5, size, size);
}

/** Draws the network; expects the "lighter" composite mode to be set by the caller. */
export function drawStarNetwork(ctx: CanvasRenderingContext2D, net: StarNetwork, f: Frame): void {
  const { slots, dust } = net;

  // Star dust — square pixels, like the halftone hands.
  for (const d of dust) {
    const a = d.base * (0.55 + 0.45 * Math.sin(f.t * d.speed + d.phase));
    ctx.fillStyle = `rgba(${STAR_RGB}, ${a.toFixed(3)})`;
    ctx.fillRect(d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
  }

  // The rail: one straight, faint line through all the tabs.
  ctx.lineCap = "round";
  ctx.lineWidth = 0.8;
  for (let k = 1; k < slots.length; k += 1) {
    const a = slots[k - 1];
    const b = slots[k];
    const empty = !a.modeId || !b.modeId;
    ctx.setLineDash(empty ? [2, 6] : []);
    ctx.strokeStyle = `rgba(${STAR_RGB}, ${empty ? 0.1 : 0.2})`;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Strings: halftone squares rising from the hand's index fingertip and fanning out to
  // each live tab. Quiet at rest; the focused tab's string brightens, a running mode's
  // string pulses a little faster.
  const grid = Math.max(3, f.cell * 0.5);
  slots.forEach((s, i) => {
    if (!s.tip || !s.modeId) return;
    const hot = f.hover === s.modeId;
    const run = f.running[s.modeId];
    const p0: Pt = [s.tip.x, s.tip.y];
    const p1: Pt = [s.x, s.y + NODE_R];
    const dy = p0[1] - p1[1];
    // the bundle leaves the fingertip together, then each string bends off to its tab
    const c1: Pt = [p0[0] + (p1[0] - p0[0]) * 0.12, p0[1] - dy * 0.55];
    const c2: Pt = [p1[0], p1[1] + dy * 0.45];

    let len = 0;
    let prev = p0;
    for (let k = 1; k <= 24; k += 1) {
      const q = cubicAt(p0, c1, c2, p1, k / 24);
      len += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      prev = q;
    }
    const n = Math.max(2, Math.floor(len / Math.max(5, f.cell * 1.1)));
    const hand = s.side === 0 ? [194, 194, 191] : [194, 122, 88];
    const star = [214, 222, 255];
    let lastX = NaN;
    let lastY = NaN;
    for (let j = 1; j < n; j += 1) {
      const p = j / n;
      const [rx, ry] = cubicAt(p0, c1, c2, p1, p);
      const x = Math.round(rx / grid) * grid;
      const y = Math.round(ry / grid) * grid;
      if (x === lastX && y === lastY) continue;
      lastX = x;
      lastY = y;
      const wave = 0.5 + 0.5 * Math.sin(p * 9 - f.t * (run ? 2.4 : 1.4) + i * 1.9);
      const lum = Math.min(1, 0.2 + 0.28 * wave + (hot ? 0.45 : run ? 0.12 : 0));
      const sq = f.cell * (0.2 + 0.46 * Math.pow(lum, 0.85)) * (1 - p * 0.35);
      const mix = Math.min(1, p * 1.4);
      const r = Math.round(hand[0] + (star[0] - hand[0]) * mix);
      const g = Math.round(hand[1] + (star[1] - hand[1]) * mix);
      const b = Math.round(hand[2] + (star[2] - hand[2]) * mix);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(lum * (hot ? 0.95 : 0.7)).toFixed(3)})`;
      ctx.fillRect(x - sq / 2, y - sq / 2, sq, sq);
    }

    // The knot on the fingertip.
    ctx.fillStyle = `rgba(246, 248, 255, ${hot ? 0.95 : 0.6})`;
    ctx.fillRect(p0[0] - 1.5, p0[1] - 1.5, 3, 3);

    if (hot || run) {
      const p = (f.t * (hot ? 0.3 : 0.18) + i * 0.31) % 1;
      spark(ctx, cubicAt(p0, c1, c2, p1, p), Math.sin(p * Math.PI) * (hot ? 0.9 : 0.55), hot ? 2.2 : 1.6);
    }
  });
}
