import React, { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Settings, Square, X } from "lucide-react";
import { APP_MODES, type AppModeId, type ShellViewId } from "../../modes/modeRegistry";
import { openAppSettings } from "../settings/AppSettings";
import { useHubSettings } from "../../utils/hubSettings";
import HubConstellation from "./HubConstellation";
import UpdateHubButton from "../updates/UpdateHubButton";
import { useOpenModeWindows, useRunningModes } from "./modeStatus";
import { buildStarNetwork, drawStarNetwork, type ContourPoint, type StarNetwork, type StarSlot } from "./starNetwork";
import "./multitoolHub.css";

export type AppMode = ShellViewId;

/** Top bar of the Hub: wordmark, settings, window controls. The mode tabs live on the hands. */
const HubHeader: React.FC<{ onSelectMode: (mode: AppMode) => void }> = ({ onSelectMode }) => (
  <header className="cvc-hub-header">
    <div className="cvc-hub-left">
      <button
        type="button"
        className="cvc-hub-brand"
        onClick={() => onSelectMode("hub")}
        title="ComposeVC Multitool Hub"
      >
        <span className="cvc-hub-wordmark">
          <span className="cvc-hub-word-main">COMPOSE</span>
          <span className="cvc-hub-word-vc">VC</span>
        </span>
      </button>
      <UpdateHubButton />
    </div>

    <div className="cvc-hub-right">
      <button
        type="button"
        className="cvc-hub-gear-btn"
        onClick={() => openAppSettings("hub")}
        title="Настройки"
        aria-label="Настройки"
      >
        <Settings className="w-3.5 h-3.5" />
      </button>
      <div className="cvc-hub-winbtns">
        <button
          type="button"
          className="cvc-hub-winbtn"
          aria-label="Minimize"
          onClick={() => void window.lopster?.minimize?.()}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          className="cvc-hub-winbtn"
          aria-label="Maximize"
          onClick={() => void window.lopster?.toggleMaximize?.()}
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          type="button"
          className="cvc-hub-winbtn is-close"
          aria-label="Close"
          onClick={() => void window.lopster?.close?.()}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </header>
);

/* ═══════════════════════════════════════════════════════════════════════════
   1-TO-1 ANATOMICAL HALFTONE MATRICES SAMPLED FROM THE REFERENCE PHOTO
   44x30 metallic robotic hand (left) + 44x28 warm human hand (right).
   Each hex char (1..f) encodes the exact luminance of that halftone square.
   ═══════════════════════════════════════════════════════════════════════════ */

const ROBOT_GRID: readonly string[] = [
  "............................................",
  ".111........................................",
  ".1122.......................................",
  ".1121124433.................................",
  ".1...34456677761............................",
  "....13456667899877..........................",
  "....123567999aabbcca91......................",
  "...111235689abbbbcceda84....................",
  "....11124578abccdddfdddda1..................",
  ".....111245678acdeeffdebdbab9aa.............",
  "......34532655678aceff5fffffffd3c6..........",
  ".....124577373334446735887777831ffd83.......",
  ".....12357873145555561189889882478ffcb......",
  ".....11236896217689956516646ac2.77665fca4...",
  "......122489943642.2245254758da..14.778ac2..",
  "......1123711.33.......125475ac8....178761..",
  ".......12111a96..........3747561.......2....",
  "........3.349ba2..........215176b...........",
  "..........2359b91.........4545666...........",
  "..........1246cc9.........5547676...........",
  "............337c35........7638676...........",
  "............23415bb2....5555556661..........",
  ".............2..46bb...29764.1482...........",
  "...............4654a8.157761.7755...........",
  "................47653.1581...6543...........",
  ".................3662..1.....544............",
  ".............................474............",
  "..............................3.............",
  "............................................",
  "............................................",
];

const HUMAN_GRID: readonly string[] = [
  "............................................",
  "............................................",
  "............................................",
  "...6eeddca9bdb91............................",
  "...9abcdddeeeedcb1..........................",
  "....2455668aabbabcb.........................",
  "........44444559abcc3.......................",
  "...........443368abccdcb....................",
  "............dde4679abdddddc.................",
  "..........2dbccc44569bcccccb9...............",
  "........6adb8656664469abccbba96.............",
  ".......bbc9532344334589bcaaaaa88............",
  "......6ca75333344424357ab9a9998876..........",
  ".....aca8545a84243344697888888877764........",
  ".....db545a87553444474999a988877766544......",
  "....ca56c83556abcb8a98accbaa988665554431....",
  "...a85586666becdeeebbcddeccca9876555443211..",
  "...656568888eddbababdddeeddca98776544332211.",
  "...126673..598865665789abb9a998776543322111.",
  "............5552333233444445555554433221111.",
  ".............24444544444332223333333211111..",
  "................1222244443322211111111111...",
  "........................444322211111111.....",
  ".........................24433221111111.....",
  "...........................2333222111111....",
  "................................11111111....",
  "..................................111111....",
  "...................................11111....",
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function mixRgb(c1: [number, number, number], c2: [number, number, number], t: number): [number, number, number] {
  return [Math.round(lerp(c1[0], c2[0], t)), Math.round(lerp(c1[1], c2[1], t)), Math.round(lerp(c1[2], c2[2], t))];
}

function robotColor(lum: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, lum));
  if (k < 0.35) return mixRgb([26, 26, 25], [92, 92, 90], k / 0.35);
  if (k < 0.72) return mixRgb([92, 92, 90], [194, 194, 191], (k - 0.35) / 0.37);
  return mixRgb([194, 194, 191], [242, 242, 240], (k - 0.72) / 0.28);
}

function humanColor(lum: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, lum));
  if (k < 0.32) return mixRgb([44, 22, 14], [116, 62, 42], k / 0.32);
  if (k < 0.70) return mixRgb([116, 62, 42], [194, 122, 88], (k - 0.32) / 0.38);
  return mixRgb([194, 122, 88], [244, 200, 172], (k - 0.70) / 0.30);
}

type TipDot = { x: number; y: number; size: number; weight: number; side: number };
type HandCell = { x: number; y: number; sq: number; color: string; alive: boolean; respawnAt: number };

function paintReferenceHands(
  hctx: CanvasRenderingContext2D,
  width: number,
  height: number
): { tipDots: TipDot[]; cells: HandCell[]; contours: [ContourPoint[], ContourPoint[]] } {
  hctx.fillStyle = "#131312";
  hctx.fillRect(0, 0, width, height);

  const cols = ROBOT_GRID[0].length;
  // Each hand spans ~39% of screen width flush from its screen edge, leaving a clean ~22% gap in center
  const handW = width * 0.39;
  const cell = handW / cols;
  const tipDots: TipDot[] = [];
  const cells: HandCell[] = [];
  const candidates: Array<{ x: number; y: number; size: number; side: number; dist: number }> = [];
  const contours: [ContourPoint[], ContourPoint[]] = [[], []];

  const drawGrid = (
    grid: readonly string[],
    originX: number,
    originY: number,
    isRobot: boolean
  ) => {
    for (let r = 0; r < grid.length; r += 1) {
      const row = grid[r];
      // Innermost square of the row: the silhouette edge the fingers point with.
      let edge: ContourPoint | null = null;
      for (let c = 0; c < row.length; c += 1) {
        const ch = row[c];
        if (ch === ".") continue;
        const val = parseInt(ch, 16);
        if (!val) continue;
        const lum = val / 15;
        const [cr, cg, cb] = isRobot ? robotColor(lum) : humanColor(lum);
        const sq = cell * (0.28 + 0.58 * Math.pow(lum, 0.85));
        const px = originX + (c + 0.5) * cell;
        const py = originY + (r + 0.5) * cell;
        const color = `rgb(${cr},${cg},${cb})`;
        hctx.fillStyle = color;
        hctx.fillRect(px - sq * 0.5, py - sq * 0.5, sq, sq);
        cells.push({ x: px, y: py, sq, color, alive: true, respawnAt: 0 });

        // Every square is a fingertip candidate; the nearest ones of each hand are picked below.
        candidates.push({ x: px, y: py, size: sq, side: isRobot ? 0 : 1, dist: Math.hypot(px - width * 0.5, py - height * 0.52) });
        if (!edge || (isRobot ? px > edge.x : px < edge.x)) edge = { x: px, y: py, size: sq };
      }
      if (edge) contours[isRobot ? 0 : 1].push(edge);
    }
  };

  // Left robotic hand flush against left edge (x = 0), positioned slightly upper-middle like the photo
  const robotH = ROBOT_GRID.length * cell;
  const robotY = height * 0.50 - robotH * 0.48;
  drawGrid(ROBOT_GRID, 0, robotY, true);

  // Right human hand flush against right edge (x = width), positioned slightly lower-right like the photo
  const humanH = HUMAN_GRID.length * cell;
  const humanY = height * 0.54 - humanH * 0.34;
  drawGrid(HUMAN_GRID, width - handW, humanY, false);

  // The fingers closest to the centre, per hand — both hands receive the stream.
  for (const side of [0, 1]) {
    const near = candidates.filter((c) => c.side === side).sort((a, b) => a.dist - b.dist).slice(0, 56);
    near.forEach((c, i) => tipDots.push({ x: c.x, y: c.y, size: c.size, weight: 1 - i / near.length, side }));
  }
  return { tipDots, cells, contours };
}

/* ═══════════════════════════════════════════════════════════════════════════
   TRANSPARENT 3D GLASS-CRYSTAL CROSS (3 INTERSECTING ORTHOGONAL PRISMS)
   Translucent Fresnel glass faces, visible internal edges, sapphire-cobalt
   center refraction core, and crisp amber/cyan/white chromatic dispersion.
   ═══════════════════════════════════════════════════════════════════════════ */

type Vec3 = [number, number, number];
type GlassFace = {
  verts: [Vec3, Vec3, Vec3, Vec3];
  kind: "arm" | "cap" | "core";
};
type GlassEdge = {
  a: Vec3;
  b: Vec3;
  kind: "outer" | "core";
};

function buildCrystalCross(): { faces: GlassFace[]; edges: GlassEdge[] } {
  const a = 0.27; // half-thickness of each square prism
  const L = 1.18; // arm reach from center
  const faces: GlassFace[] = [];
  const edges: GlassEdge[] = [];

  const pushBox = (
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    kind: GlassFace["kind"],
    skipFace?: "nx" | "px" | "ny" | "py" | "nz" | "pz",
    capFace?: "nx" | "px" | "ny" | "py" | "nz" | "pz"
  ) => {
    const c000: Vec3 = [x0, y0, z0];
    const c100: Vec3 = [x1, y0, z0];
    const c110: Vec3 = [x1, y1, z0];
    const c010: Vec3 = [x0, y1, z0];
    const c001: Vec3 = [x0, y0, z1];
    const c101: Vec3 = [x1, y0, z1];
    const c111: Vec3 = [x1, y1, z1];
    const c011: Vec3 = [x0, y1, z1];

    const defs: Array<{ key: "nx" | "px" | "ny" | "py" | "nz" | "pz"; verts: [Vec3, Vec3, Vec3, Vec3] }> = [
      { key: "pz", verts: [c001, c101, c111, c011] },
      { key: "nz", verts: [c100, c000, c010, c110] },
      { key: "nx", verts: [c000, c001, c011, c010] },
      { key: "px", verts: [c101, c100, c110, c111] },
      { key: "py", verts: [c011, c111, c110, c010] },
      { key: "ny", verts: [c000, c100, c101, c001] },
    ];

    for (const d of defs) {
      if (d.key === skipFace) continue;
      faces.push({
        verts: d.verts,
        kind: d.key === capFace ? "cap" : kind,
      });
    }

    const edgeKind: GlassEdge["kind"] = kind === "core" ? "core" : "outer";
    const boxEdges: Array<[Vec3, Vec3]> = [
      [c000, c100], [c100, c110], [c110, c010], [c010, c000],
      [c001, c101], [c101, c111], [c111, c011], [c011, c001],
      [c000, c001], [c100, c101], [c110, c111], [c010, c011],
    ];
    for (const [p1, p2] of boxEdges) {
      edges.push({ a: p1, b: p2, kind: edgeKind });
    }
  };

  // Central sapphire refraction cube
  pushBox(-a, a, -a, a, -a, a, "core");
  // 6 non-overlapping square glass arms (+X, -X, +Y, -Y, +Z, -Z)
  pushBox(a, L, -a, a, -a, a, "arm", "nx", "px");
  pushBox(-L, -a, -a, a, -a, a, "arm", "px", "nx");
  pushBox(-a, a, a, L, -a, a, "arm", "ny", "py");
  pushBox(-a, a, -L, -a, -a, a, "arm", "py", "ny");
  pushBox(-a, a, -a, a, a, L, "arm", "nz", "pz");
  pushBox(-a, a, -a, a, -L, -a, "arm", "pz", "nz");

  return { faces, edges };
}

const CRYSTAL_CROSS = buildCrystalCross();

type LiquidBubble = {
  rx: number; // -1..1 relative horizontal offset inside cross
  ry: number; // 0..1 depth below liquid surface
  size: number;
  speed: number;
  wobblePhase: number;
  alpha: number;
};

function rotateVec3(v: Vec3, rx: number, ry: number, rz: number): Vec3 {
  let [x, y, z] = v;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  let ny = y * cx - z * sx;
  let nz = y * sx + z * cx;
  y = ny;
  z = nz;
  const cy = Math.cos(ry), sy = Math.sin(ry);
  let nx = x * cy + z * sy;
  nz = -x * sy + z * cy;
  x = nx;
  z = nz;
  const cz = Math.cos(rz), sz = Math.sin(rz);
  nx = x * cz - y * sz;
  ny = x * sz + y * cz;
  return [nx, ny, z];
}

interface MultitoolHubProps {
  onSelectMode: (mode: AppMode) => void;
}

const MultitoolHub: React.FC<MultitoolHubProps> = ({ onSelectMode }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hubSettings] = useHubSettings();
  const animEnabled = hubSettings.hubAnimations && !hubSettings.reduceMotion;
  const running = useRunningModes();
  const openWindows = useOpenModeWindows();
  const [slots, setSlots] = useState<StarSlot[]>([]);
  const hoverRef = useRef<AppModeId | null>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  /** Set only while the canvas is static (animations off): repaints one frame on demand. */
  const redrawRef = useRef<(() => void) | null>(null);
  const onHover = useCallback((id: AppModeId | null) => {
    hoverRef.current = id;
    redrawRef.current?.();
  }, []);

  // Quick keyboard navigation driven automatically by APP_MODES (Enter -> first mode)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter" && APP_MODES[0]) {
        onSelectMode(APP_MODES[0].id);
        return;
      }
      const match = APP_MODES.find((m) => m.shortcut === e.key);
      if (match) onSelectMode(match.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSelectMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { alpha: false });
    if (!canvas || !ctx) return;

    const handsCanvas = document.createElement("canvas");
    const hctx = handsCanvas.getContext("2d", { alpha: false });

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let tipDots: TipDot[] = [];
    let handCells: HandCell[] = [];
    let tipGlow: number[] = [];
    let leftTips: number[] = [];
    let rightTips: number[] = [];
    let net: StarNetwork = { slots: [], dust: [] };
    const BG = "#131312";
    const DIGITS = ["0", "1", "*"];
    const pickDigit = () => DIGITS[Math.floor(Math.random() * DIGITS.length)];
    const MONO = 'ui-monospace, "JetBrains Mono", Consolas, monospace';

    type Bit = { x: number; y: number; vx: number; vy: number; life: number; fade: number; size: number; color: string; ch: string | null };
    type Regrow = { cell: HandCell; t: number };
    /** A glint of light flying from the glyph to a tab star or a fingertip. */
    type Stream = {
      sx: number; sy: number; c1x: number; c1y: number; tx: number; ty: number;
      p: number; speed: number; size: number; target: "tip" | "star"; idx: number; wob: number;
    };
    const bits: Bit[] = [];
    const regrows: Regrow[] = [];
    const streams: Stream[] = [];
    let starFlash: number[] = [];

    // Soft round light, rendered once and stamped for every glint.
    const glow = document.createElement("canvas");
    glow.width = 64;
    glow.height = 64;
    const gctx = glow.getContext("2d");
    if (gctx) {
      const g = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, "rgba(255, 255, 255, 1)");
      g.addColorStop(0.18, "rgba(230, 236, 255, 0.75)");
      g.addColorStop(0.45, "rgba(190, 205, 255, 0.22)");
      g.addColorStop(1, "rgba(190, 205, 255, 0)");
      gctx.fillStyle = g;
      gctx.fillRect(0, 0, 64, 64);
    }
    const stamp = (x: number, y: number, size: number, a: number) => {
      if (a <= 0.003) return;
      ctx.globalAlpha = Math.min(1, a);
      ctx.drawImage(glow, x - size / 2, y - size / 2, size, size);
    };

    /* The Thinking glyph: pixel asterisk, 19×19 cells, arms breathe in a wave. */
    const GH = 13;
    const glyphCells: Array<{ gx: number; gy: number; arm: number; dist: number }> = [];
    for (let gy = -GH; gy <= GH; gy += 1) {
      for (let gx = -GH; gx <= GH; gx += 1) {
        const r = Math.hypot(gx, gy);
        const th = Math.atan2(gy, gx);
        if (r <= 2.3) {
          glyphCells.push({ gx, gy, arm: -1, dist: 0 });
          continue;
        }
        for (let k = 0; k < 8; k += 1) {
          const a = (k * Math.PI) / 4;
          const along = r * Math.cos(th - a);
          const d = Math.abs(r * Math.sin(th - a));
          const w = 1.35 - 0.7 * Math.min(1, along / GH);
          if (along > 0 && along <= GH + 0.3 && d <= w) {
            glyphCells.push({ gx, gy, arm: k, dist: along });
            break;
          }
        }
      }
    }
    const armBase = Array.from({ length: 8 }, () => 0.78 + Math.random() * 0.22);
    const glyphPhase = Math.random() * Math.PI * 2;

    const eraseCell = (c: HandCell) => {
      if (!hctx) return;
      hctx.fillStyle = BG;
      hctx.fillRect(c.x - c.sq * 0.5 - 0.6, c.y - c.sq * 0.5 - 0.6, c.sq + 1.2, c.sq + 1.2);
    };
    const paintCell = (c: HandCell) => {
      if (!hctx) return;
      hctx.fillStyle = c.color;
      hctx.fillRect(c.x - c.sq * 0.5, c.y - c.sq * 0.5, c.sq, c.sq);
    };

    /** Hand squares under the cursor come loose and scatter; they grow back a moment later. */
    const dissolveAt = (x: number, y: number) => {
      const R = Math.min(width, height) * 0.075;
      const now = performance.now();
      for (const c of handCells) {
        if (!c.alive) continue;
        const d = Math.hypot(c.x - x, c.y - y);
        if (d > R) continue;
        if (d > R * 0.6 && Math.random() < 0.5) continue;
        c.alive = false;
        c.respawnAt = now + 1400 + Math.random() * 2200;
        eraseCell(c);
        if (bits.length < 900) {
          const ang = Math.atan2(c.y - y, c.x - x) + (Math.random() - 0.5) * 0.9;
          const sp = 0.6 + Math.random() * 2.2 + (1 - d / R) * 1.5;
          bits.push({
            x: c.x, y: c.y,
            vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 0.4,
            life: 1, fade: 0.012 + Math.random() * 0.02,
            size: c.sq, color: c.color,
            ch: Math.random() < 0.18 ? pickDigit() : null,
          });
        }
      }
    };

    const pointer = { x: 0, y: 0, tx: 0, ty: 0, lastX: -9999, lastY: -9999 };
    const onPointerMove = (e: PointerEvent) => {
      pointer.tx = (e.clientX / Math.max(1, width) - 0.5) * 2;
      pointer.ty = (e.clientY / Math.max(1, height) - 0.5) * 2;
      if (!animEnabled) return;
      if (Math.hypot(e.clientX - pointer.lastX, e.clientY - pointer.lastY) < 6) return;
      pointer.lastX = e.clientX;
      pointer.lastY = e.clientY;
      dissolveAt(e.clientX, e.clientY);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const rebuildHands = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      handsCanvas.width = canvas.width;
      handsCanvas.height = canvas.height;
      if (!hctx) return;
      hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const painted = paintReferenceHands(hctx, width, height);
      tipDots = painted.tipDots;
      handCells = painted.cells;
      tipGlow = tipDots.map(() => 0);
      leftTips = tipDots.map((d, i) => (d.side === 0 ? i : -1)).filter((i) => i >= 0);
      rightTips = tipDots.map((d, i) => (d.side === 1 ? i : -1)).filter((i) => i >= 0);
      net = buildStarNetwork(painted.contours, width, height, APP_MODES.map((m) => m.id));
      setSlots(net.slots);
      starFlash = net.slots.map(() => 0);
      streams.length = 0;
      regrows.length = 0;
    };

    rebuildHands();
    const onResize = () => {
      rebuildHands();
      redrawRef.current?.();
    };
    window.addEventListener("resize", onResize);

    let rafId = 0;
    let prevNow = performance.now();
    const startTime = prevNow;

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - prevNow) / 1000);
      prevNow = now;
      const t = (now - startTime) / 1000;
      const k60 = dt * 60;

      pointer.x += (pointer.tx - pointer.x) * 0.06;
      pointer.y += (pointer.ty - pointer.y) * 0.06;

      for (const c of handCells) {
        if (!c.alive && now >= c.respawnAt) {
          c.alive = true;
          regrows.push({ cell: c, t: 0 });
        }
      }

      // 1. Background + halftone hands
      ctx.globalCompositeOperation = "source-over";
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(handsCanvas, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const minDim = Math.min(width, height);
      const cx = width * 0.5 + pointer.x * 6;
      const cy = height * 0.51 + pointer.y * 5;

      // Regrowing squares pop back in, then settle into the hands layer.
      for (let i = regrows.length - 1; i >= 0; i -= 1) {
        const r = regrows[i];
        r.t += dt * 2.6;
        const e = Math.min(1, r.t);
        const s = r.cell.sq * (1 + 0.25 * Math.sin(e * Math.PI)) * e;
        ctx.globalAlpha = e;
        ctx.fillStyle = r.cell.color;
        ctx.fillRect(r.cell.x - s * 0.5, r.cell.y - s * 0.5, s, s);
        if (r.t >= 1) {
          paintCell(r.cell);
          regrows.splice(i, 1);
        }
      }
      ctx.globalAlpha = 1;

      // 2. Soft gray aura behind the glyph
      ctx.globalCompositeOperation = "lighter";
      const pulse = 0.92 + 0.08 * Math.sin(t * 1.8);
      const glowR = minDim * 0.2 * pulse;
      const aura = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
      aura.addColorStop(0, "rgba(230, 230, 226, 0.07)");
      aura.addColorStop(0.5, "rgba(200, 200, 196, 0.025)");
      aura.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Fingertips light up where the stream lands.
      for (let i = 0; i < tipDots.length; i += 1) {
        const d = tipDots[i];
        const g = tipGlow[i] * 0.75 + d.weight * (0.035 + 0.025 * Math.sin(t * 2 + i));
        if (g > 0.01) {
          ctx.fillStyle = `rgba(240, 240, 236, ${Math.min(0.85, g).toFixed(3)})`;
          ctx.fillRect(d.x - d.size * 0.5, d.y - d.size * 0.5, d.size, d.size);
        }
        tipGlow[i] *= Math.pow(0.9, k60);
      }

      // 2b. Celestial network: tabs on the fingertips, wired to each other and to the glyph.
      const cell = Math.max(3.5, minDim * 0.0092);
      drawStarNetwork(ctx, net, {
        t,
        cell,
        hover: hoverRef.current,
        running: runningRef.current,
      });

      // 3. The Thinking glyph, spinning in 3D
      ctx.globalCompositeOperation = "source-over";
      const sweep = Math.sin(t * 0.7) * 1.3;
      const spinY = t * 0.9 + pointer.x * 0.6;
      const rz = Math.sin(t * 0.35) * 0.25 + pointer.y * 0.2;
      const cosY = Math.cos(spinY);
      const sinY = Math.sin(spinY);
      const facing = Math.abs(cosY);
      const cosZ = Math.cos(rz);
      const sinZ = Math.sin(rz);
      const lens = armBase.map(
        (b, k) => GH * b * (0.6 + 0.4 * (0.5 + 0.5 * Math.sin(t * 2.2 - k * 0.785 + glyphPhase)))
      );
      const tips: Array<[number, number]> = [];
      for (const gc of glyphCells) {
        if (gc.arm >= 0 && gc.dist > lens[gc.arm] + 0.3) continue;
        const lx = gc.gx * cell;
        const ly = gc.gy * cell;
        const rx = lx * cosZ - ly * sinZ;
        const ry = lx * sinZ + ly * cosZ;
        const z = rx * sinY;
        const persp = 700 / (700 - z);
        const sx = cx + rx * cosY * persp;
        const sy = cy + ry * persp;
        const tip = gc.arm >= 0 && gc.dist > lens[gc.arm] - 1.4;
        if (tip) tips.push([sx, sy]);
        const depth = 0.84 + 0.16 * Math.max(-1, Math.min(1, z / (GH * cell)));
        const band = Math.exp(-Math.pow((gc.gx + gc.gy) / (GH * 1.4) - sweep, 2) * 9);
        const shade = ((cosY >= 0 ? 0.58 : 0.4) + 0.36 * facing) * depth + band * 0.22 * facing;
        const w = cell * 0.82 * Math.max(0.14, facing) * persp;
        const h = cell * 0.82 * persp;
        const a = Math.min(1, gc.arm < 0 ? shade + 0.12 : shade * (1 - (gc.dist / GH) * 0.3));
        ctx.fillStyle = gc.arm < 0 ? `rgba(248, 248, 244, ${a.toFixed(3)})` : `rgba(236, 236, 232, ${a.toFixed(3)})`;
        ctx.fillRect(sx - w * 0.5, sy - h * 0.5, w, h);
      }

      // 4. Glints: now and then a small spark of light leaves the glyph's arm tips and
      //    drifts slowly up to a tab star or out to a fingertip, flaring softly where it lands.
      const liveStars = net.slots.map((sl, i) => (sl.modeId ? i : -1)).filter((i) => i >= 0);
      // About one glint a second, never more than a dozen in the air.
      if (animEnabled && tips.length && streams.length < 12 && Math.random() < dt * 1.2) {
        for (let n = 0; n < 1; n += 1) {
          const toStar = liveStars.length > 0 && Math.random() < 0.55;
          let tx: number;
          let ty: number;
          let idx: number;
          if (toStar) {
            const hover = hoverRef.current;
            const hot = hover ? liveStars.find((i) => net.slots[i].modeId === hover) : undefined;
            idx = hot !== undefined && Math.random() < 0.5 ? hot : liveStars[Math.floor(Math.random() * liveStars.length)];
            tx = net.slots[idx].x;
            ty = net.slots[idx].y;
          } else {
            const pool = Math.random() < 0.5 ? leftTips : rightTips;
            if (!pool.length) continue;
            // squared random: the nearest fingers get most of the light
            idx = pool[Math.floor(Math.pow(Math.random(), 2) * pool.length)];
            tx = tipDots[idx].x;
            ty = tipDots[idx].y;
          }
          const near = tips.filter(([x]) => (tx < cx ? x < cx : x >= cx));
          const from = near.length ? near : tips;
          const [sx0, sy0] = from[Math.floor(Math.random() * from.length)];
          const dist = Math.hypot(tx - sx0, ty - sy0) || 1;
          const nx = -(ty - sy0) / dist;
          const ny = (tx - sx0) / dist;
          const bend = (Math.random() - 0.5) * dist * 0.5;
          streams.push({
            sx: sx0, sy: sy0,
            c1x: (sx0 + tx) / 2 + nx * bend, c1y: (sy0 + ty) / 2 + ny * bend - dist * 0.1,
            tx, ty,
            p: 0, speed: 0.11 + Math.random() * 0.07,
            size: cell * (1 + Math.random() * 0.5),
            target: toStar ? "star" : "tip", idx, wob: Math.random() * Math.PI * 2,
          });
        }
      }
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = "rgb(236, 240, 255)";
      ctx.lineWidth = 0.6;
      const ease = (v: number) => v * v * (3 - 2 * v);
      for (let i = streams.length - 1; i >= 0; i -= 1) {
        const s = streams[i];
        s.p += s.speed * dt;
        if (s.p >= 1) {
          if (s.target === "star") starFlash[s.idx] = Math.min(1, (starFlash[s.idx] ?? 0) + 0.8);
          else tipGlow[s.idx] = Math.min(1, tipGlow[s.idx] + 0.5);
          streams.splice(i, 1);
          continue;
        }
        const at = (pp: number): [number, number] => {
          const q = 1 - pp;
          return [
            q * q * s.sx + 2 * q * pp * s.c1x + pp * pp * s.tx,
            q * q * s.sy + 2 * q * pp * s.c1y + pp * pp * s.ty,
          ];
        };
        // eased flight: lifts off gently, glides, settles into the target
        const p = ease(s.p);
        const a = Math.sin(Math.min(1, s.p * 1.1) * Math.PI) * 0.85;
        const tw = 0.8 + 0.2 * Math.sin(t * 2.6 + s.wob);
        // long, fine tail
        for (let k = 1; k <= 8; k += 1) {
          const raw = s.p - k * 0.012;
          if (raw <= 0) break;
          const [qx, qy] = at(ease(raw));
          stamp(qx, qy, s.size * (1 - k * 0.09), a * (0.3 - k * 0.033));
        }
        const [x, y] = at(p);
        stamp(x, y, s.size * tw, a);
        // thin four-point flare
        const f = s.size * 0.75 * tw;
        ctx.globalAlpha = a * 0.35;
        ctx.beginPath();
        ctx.moveTo(x - f, y);
        ctx.lineTo(x + f, y);
        ctx.moveTo(x, y - f);
        ctx.lineTo(x, y + f);
        ctx.stroke();
      }
      // A tab star flares when a glint reaches it.
      for (let i = 0; i < starFlash.length; i += 1) {
        const fl = starFlash[i];
        if (fl < 0.01) continue;
        const sl = net.slots[i];
        stamp(sl.x, sl.y, 26 + 30 * fl, fl * 0.55);
        starFlash[i] = fl * Math.pow(0.965, k60);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.font = `600 ${Math.round(cell * 1.1)}px ${MONO}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // 5. Loose hand squares drifting away under the cursor
      for (let i = bits.length - 1; i >= 0; i -= 1) {
        const b = bits[i];
        b.x += b.vx * k60;
        b.y += b.vy * k60;
        b.vx *= Math.pow(0.97, k60);
        b.vy = b.vy * Math.pow(0.97, k60) + 0.03 * k60;
        b.life -= b.fade * k60;
        if (b.life <= 0) {
          bits.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = b.life;
        if (b.ch) {
          ctx.fillStyle = "#c8c8c4";
          ctx.fillText(b.ch, b.x, b.y);
        } else {
          const s = b.size * (0.4 + 0.6 * b.life);
          ctx.fillStyle = b.color;
          ctx.fillRect(b.x - s * 0.5, b.y - s * 0.5, s, s);
        }
      }
      ctx.globalAlpha = 1;

      if (animEnabled) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);
    redrawRef.current = animEnabled
      ? null
      : () => {
          window.cancelAnimationFrame(rafId);
          rafId = window.requestAnimationFrame(draw);
        };

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      redrawRef.current = null;
    };
  }, [animEnabled]);

  return (
    <div className="cvc-hub">
      <canvas ref={canvasRef} className="cvc-hub-canvas" aria-hidden="true" />
      <HubHeader onSelectMode={onSelectMode} />
      <HubConstellation
        slots={slots}
        running={running}
        openWindows={openWindows}
        onSelectMode={onSelectMode}
        onHover={onHover}
      />
    </div>
  );
};

export default MultitoolHub;
