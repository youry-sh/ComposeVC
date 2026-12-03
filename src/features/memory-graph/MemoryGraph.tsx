import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Minus, Plus, Search, X } from "lucide-react";
import { BAND_MAX, KIND_COLORS, buildRing, edgeControls, sectionMeta, type Ring, type RingNode } from "./ringLayout";
import "./memorygraph.css";

/**
 * Memory graph window — a ring (radial dendrogram) in the IDE's style.
 *
 * Every record sits on one outer ring, grouped by section and folder; section
 * hubs float inside, branches sweep out to the ring. Outside the ring a band of
 * halftone squares shows each record's volume, then its name, radiating outward.
 * Hover lights a record's branch and its relations (chat it came from, shared
 * tags); the legend isolates a section; search highlights matches.
 *
 * Wheel zooms around the cursor, drag pans, double-click flies to a node, Esc closes.
 */

type Props = { onClose: () => void };

const BG = "#131312";

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Pre-rendered radial glow per colour for the travelling signals. */
function makeSprite(color: string): HTMLCanvasElement {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, `${color}ff`);
  g.addColorStop(0.2, `${color}aa`);
  g.addColorStop(0.5, `${color}22`);
  g.addColorStop(1, `${color}00`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

/** Bottom edge of the app's top bar — the graph opens below it, never over it. */
function titleBarBottom(): number {
  const bar = document.querySelector(".titlebar-root");
  return bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
}

function cubic(a: number, b: number, c: number, d: number, t: number): number {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

const MemoryGraph: React.FC<Props> = ({ onClose }) => {
  const [topOffset, setTopOffset] = useState(titleBarBottom);
  const [ring, setRing] = useState<Ring | null>(null);
  const [section, setSection] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showLabels, setShowLabels] = useState(true);
  const [showLinks, setShowLinks] = useState(false);
  const [showBand, setShowBand] = useState(true);

  useEffect(() => {
    document.body.classList.add("memory-graph-open");
    return () => document.body.classList.remove("memory-graph-open");
  }, []);
  useEffect(() => {
    const update = () => setTopOffset(titleBarBottom());
    const bar = document.querySelector(".titlebar-root");
    const observer = bar ? new ResizeObserver(update) : null;
    if (bar) observer?.observe(bar);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({
    ring: null as Ring | null,
    cam: { x: 0, y: 0, k: 0.05 },
    target: null as null | { x: number; y: number; k: number },
    fitted: false,
    grownAt: 0,
    hover: null as RingNode | null,
    drag: null as null | { x: number; y: number; cx: number; cy: number },
    sprites: new Map<string, HTMLCanvasElement>(),
    pulses: [] as Array<{ path: RingNode[]; t: number; speed: number }>,
    section: null as string | null,
    matches: null as Set<RingNode> | null,
    showLabels: true,
    showLinks: false,
    showBand: true,
  });

  const fitTarget = useCallback(() => {
    const st = stateRef.current;
    const canvas = canvasRef.current;
    if (!st.ring || !canvas) return null;
    const span = (st.ring.labelR + 170) * 2;
    return { x: 0, y: 0, k: Math.min(canvas.clientWidth, canvas.clientHeight) / span };
  }, []);

  const load = useCallback(async () => {
    const data = await window.lopster?.globalMemoryGraph?.().catch(() => null);
    if (!data || ("ok" in data && data.ok === false) || !("nodes" in data)) return;
    const st = stateRef.current;
    const next = buildRing(data);
    st.ring = next;
    st.hover = null;
    st.pulses = [];
    setRing(next);
    if (!st.fitted && next) {
      const fit = fitTarget();
      if (fit) {
        st.cam = { ...fit };
        st.grownAt = performance.now();
        st.fitted = true;
      }
    }
  }, [fitTarget]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Mirror UI state into the render loop.
  useEffect(() => {
    const st = stateRef.current;
    st.section = section;
    st.showLabels = showLabels;
    st.showLinks = showLinks;
    st.showBand = showBand;
    const q = query.trim().toLowerCase();
    st.matches = q && ring ? new Set(ring.leaves.filter((l) => l.label.toLowerCase().includes(q))) : null;
  }, [section, query, showLabels, showLinks, showBand, ring]);

  const flyTo = useCallback((node: RingNode) => {
    const st = stateRef.current;
    if (!st.ring) return;
    if (node.isLeaf) {
      const r = (st.ring.R + st.ring.labelR) / 2;
      st.target = { x: Math.cos(node.angle) * r, y: Math.sin(node.angle) * r, k: 18 / (st.ring.step * st.ring.R) };
    } else {
      const canvas = canvasRef.current;
      const span = Math.max(80, (node.a1 - node.a0) * st.ring.R * 1.1);
      st.target = { x: node.x, y: node.y, k: Math.min(canvas?.clientWidth ?? 800, canvas?.clientHeight ?? 600) / span };
    }
  }, []);

  const zoomBy = (factor: number) => {
    const st = stateRef.current;
    const base = st.target ?? st.cam;
    st.target = { x: base.x, y: base.y, k: Math.min(60, Math.max(0.02, base.k * factor)) };
  };
  const fitAll = () => {
    const fit = fitTarget();
    if (fit) stateRef.current.target = fit;
  };

  // Render loop.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const st = stateRef.current;
    let raf = 0;
    let last = performance.now();
    const sprite = (color: string) => {
      let s = st.sprites.get(color);
      if (!s) {
        s = makeSprite(color);
        st.sprites.set(color, s);
      }
      return s;
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(64, now - last);
      last = now;
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      if (st.target) {
        const ease = 1 - Math.pow(0.0015, dt / 1000);
        st.cam.x += (st.target.x - st.cam.x) * ease;
        st.cam.y += (st.target.y - st.cam.y) * ease;
        st.cam.k *= Math.pow(st.target.k / st.cam.k, ease);
        if (Math.abs(st.target.k / st.cam.k - 1) < 0.002 && Math.hypot(st.target.x - st.cam.x, st.target.y - st.cam.y) * st.cam.k < 0.5) st.target = null;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, W, H);
      const ring = st.ring;
      if (!ring) return;

      // The ring unfolds once when the window opens.
      const growT = Math.min(1, (now - st.grownAt) / 1100);
      const g = 1 - Math.pow(1 - growT, 3);
      const { x: cx, y: cy, k } = st.cam;
      const sx = (x: number) => (x * g - cx) * k + W / 2;
      const sy = (y: number) => (y * g - cy) * k + H / 2;
      const ox = sx(0);
      const oy = sy(0);
      const { R, hubR, step, labelR } = ring;
      const arcPx = step * R * k;

      // Focus: hovered branch + relations, else the isolated section, else search hits.
      const hover = st.hover;
      let focus: Set<RingNode> | null = null;
      if (hover) {
        focus = new Set();
        for (let n: RingNode | null = hover; n; n = n.parentNode) focus.add(n);
        const down = (n: RingNode) => {
          focus?.add(n);
          n.children.forEach(down);
        };
        down(hover);
        for (const r of ring.related.get(hover) ?? []) focus.add(r);
      } else if (st.section) {
        focus = new Set(ring.nodes.filter((n) => n.section === st.section));
      } else if (st.matches) {
        focus = new Set();
        for (const m of st.matches) for (let n: RingNode | null = m; n; n = n.parentNode) focus.add(n);
      }
      const lit = (n: RingNode) => !focus || focus.has(n);
      const dimA = focus ? 0.12 : 1;

      // Wedges behind each folder, alternating shade — the ring's quiet structure.
      ring.branches.forEach((b, i) => {
        const pad = step * 0.45;
        ctx.globalAlpha = lit(b) ? 1 : 0.4;
        ctx.fillStyle = i % 2 ? "rgba(255, 255, 255, 0.022)" : "rgba(255, 255, 255, 0.04)";
        ctx.beginPath();
        ctx.arc(ox, oy, (R + 8 + BAND_MAX * ring.bandStep) * k * g, b.a0 - pad, b.a1 + pad);
        ctx.arc(ox, oy, (hubR + (R - hubR) * 0.42) * k * g, b.a1 + pad, b.a0 - pad, true);
        ctx.closePath();
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(ox, oy, R * k * g, 0, Math.PI * 2);
      ctx.stroke();

      // Branches, batched by colour and focus.
      ctx.lineCap = "round";
      const batches = new Map<string, RingNode[]>();
      for (const n of ring.nodes) {
        const p = n.parentNode;
        if (!p || p === ring.root) continue;
        const key = `${n.color}|${lit(n) ? 1 : 0}|${p.depth === 1 ? 1 : 0}`;
        const list = batches.get(key) ?? [];
        list.push(n);
        batches.set(key, list);
      }
      for (const [key, list] of batches) {
        const [color, on, top] = key.split("|");
        ctx.strokeStyle = color;
        ctx.globalAlpha = (on === "1" ? (focus ? 0.95 : 0.6) : 0.1) * g;
        ctx.lineWidth = (top === "1" ? 1.5 : 1.1) * (focus && on === "1" ? 1.3 : 1);
        ctx.beginPath();
        for (const n of list) {
          const p = n.parentNode as RingNode;
          const [c1x, c1y, c2x, c2y] = edgeControls(p, n);
          ctx.moveTo(sx(p.x), sy(p.y));
          ctx.bezierCurveTo(sx(c1x), sy(c1y), sx(c2x), sy(c2y), sx(n.x), sy(n.y));
        }
        ctx.stroke();
      }

      // Relations as chords bundled through the inside of the ring.
      const chord = (a: RingNode, b: RingNode) => {
        const mx = ((a.x + b.x) / 2) * 0.25;
        const my = ((a.y + b.y) / 2) * 0.25;
        ctx.moveTo(sx(a.x), sy(a.y));
        ctx.quadraticCurveTo(sx(mx), sy(my), sx(b.x), sy(b.y));
      };
      if (st.showLinks && !hover) {
        ctx.strokeStyle = "#d6dcff";
        ctx.globalAlpha = 0.07 * g;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        for (const [a, set] of ring.related) for (const b of set) if (hash(a.id) < hash(b.id)) chord(a, b);
        ctx.stroke();
      }
      if (hover?.isLeaf) {
        ctx.strokeStyle = hover.color;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (const b of ring.related.get(hover) ?? []) chord(hover, b);
        ctx.stroke();
      }

      // Slow signals from a hub out to a record.
      if (growT >= 1) {
        while (st.pulses.length < Math.min(8, ring.leaves.length)) {
          const leaf = ring.leaves[Math.floor(Math.random() * ring.leaves.length)];
          const path: RingNode[] = [];
          for (let n: RingNode | null = leaf; n && n !== ring.root; n = n.parentNode) path.unshift(n);
          if (path.length < 2) break;
          st.pulses.push({ path, t: 0, speed: 0.00012 + Math.random() * 0.00008 });
        }
        st.pulses = st.pulses.filter((pulse) => {
          pulse.t += pulse.speed * dt;
          if (pulse.t >= 1) return false;
          const seg = pulse.t * (pulse.path.length - 1);
          const i = Math.floor(seg);
          const f = seg - i;
          const a = pulse.path[i];
          const b = pulse.path[Math.min(pulse.path.length - 1, i + 1)];
          const [c1x, c1y, c2x, c2y] = edgeControls(a, b);
          const x = cubic(a.x, c1x, c2x, b.x, f);
          const y = cubic(a.y, c1y, c2y, b.y, f);
          const size = 12;
          ctx.globalAlpha = 0.8 * Math.sin(Math.PI * pulse.t) * (lit(b) ? 1 : 0.2);
          ctx.drawImage(sprite(b.color), sx(x) - size / 2, sy(y) - size / 2, size, size);
          return true;
        });
      }

      // Volume band: halftone squares radiating out from each record.
      if (st.showBand) {
        const sqPx = ring.sq * k * g;
        if (sqPx >= 0.8) {
          for (const leaf of ring.leaves) {
            const ca = Math.cos(leaf.angle);
            const sa = Math.sin(leaf.angle);
            const on = lit(leaf);
            const h = hash(leaf.id);
            for (let i = 0; i < leaf.band; i += 1) {
              const rr = R + 8 + i * ring.bandStep;
              const shade = 0.55 + 0.45 * (((h >> (i * 3)) & 7) / 7);
              ctx.globalAlpha = (0.85 - i * 0.055) * shade * (on ? 1 : 0.15);
              ctx.fillStyle = leaf.type === "chunk" ? KIND_COLORS[leaf.kind ?? ""] ?? leaf.color : leaf.color;
              ctx.fillRect(sx(ca * rr) - sqPx / 2, sy(sa * rr) - sqPx / 2, sqPx, sqPx);
            }
          }
        }
      }

      // Nodes: junction dots, hollow record circles, hub rings.
      ctx.globalAlpha = 1;
      for (const n of ring.nodes) {
        if (n === ring.root || n.depth === 1) continue;
        const px = sx(n.x);
        const py = sy(n.y);
        if (px < -20 || px > W + 20 || py < -20 || py > H + 20) continue;
        const on = lit(n);
        ctx.globalAlpha = (on ? 1 : 0.18) * g;
        if (n.isLeaf) {
          const r = Math.max(1.8, Math.min(4.5, arcPx * 0.3)) * (hover === n ? 1.5 : 1);
          ctx.fillStyle = BG;
          ctx.strokeStyle = n.color;
          ctx.lineWidth = hover === n ? 1.8 : 1.2;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = n.color;
          ctx.beginPath();
          ctx.arc(px, py, hover === n ? 3 : 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      for (const hub of ring.hubs) {
        const px = sx(hub.x);
        const py = sy(hub.y);
        const on = lit(hub);
        ctx.globalAlpha = (on ? 1 : 0.25) * g;
        ctx.fillStyle = BG;
        ctx.strokeStyle = hub.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, hover === hub ? 8 : 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = "600 13px Inter, system-ui, sans-serif";
        ctx.textBaseline = "middle";
        const right = Math.cos(hub.angle) >= 0;
        ctx.textAlign = right ? "left" : "right";
        ctx.fillStyle = "#ececea";
        ctx.fillText(sectionMeta(hub.label).label, px + (right ? 13 : -13), py);
      }

      // Record names radiating outward past the band.
      if (st.showLabels && arcPx >= 8.5 && growT >= 1) {
        ctx.font = "500 11px Inter, system-ui, sans-serif";
        ctx.textBaseline = "middle";
        for (const leaf of ring.leaves) {
          const ca = Math.cos(leaf.angle);
          const sa = Math.sin(leaf.angle);
          const px = sx(ca * labelR);
          const py = sy(sa * labelR);
          if (px < -260 || px > W + 260 || py < -40 || py > H + 40) continue;
          const on = lit(leaf);
          const text = leaf.label.length > 30 ? `${leaf.label.slice(0, 29)}…` : leaf.label;
          ctx.save();
          ctx.translate(px, py);
          const flip = ca < 0;
          ctx.rotate(flip ? leaf.angle + Math.PI : leaf.angle);
          ctx.textAlign = flip ? "right" : "left";
          ctx.globalAlpha = hover === leaf || st.matches?.has(leaf) ? 1 : on ? 0.78 : 0.14;
          ctx.fillStyle = hover === leaf ? leaf.color : "#dcdcda";
          ctx.fillText(text, 0, 0);
          ctx.restore();
        }
      }

      // Hover readout next to the node.
      if (hover) {
        const lines = [hover.isLeaf ? hover.label : sectionMeta(hover.label).label === hover.label ? hover.label : sectionMeta(hover.label).label];
        if (hover.type === "chunk") {
          lines.push(`${hover.weight} записей${hover.first ? ` · ${hover.first.slice(0, 10)}` : ""}${hover.last && hover.last.slice(0, 10) !== hover.first?.slice(0, 10) ? ` → ${hover.last.slice(0, 10)}` : ""}`);
          const kinds = Object.entries(hover.kinds || {})
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([kind, count]) => `${kind} ${count}`)
            .join(" · ");
          if (kinds) lines.push(kinds);
        } else if (hover.type === "chat") {
          lines.push(`чат · ${hover.weight} сообщений${hover.last ? ` · ${hover.last}` : ""}`);
        } else {
          const records = ring.leaves.filter((l) => l.a0 >= hover.a0 && l.a0 <= hover.a1 && l.section === hover.section).length;
          lines.push(`${records} записей · ${hover.children.length} ветвей`);
        }
        const tags = ring.tags.get(hover);
        if (tags?.length) lines.push(tags.slice(0, 6).join(" "));
        const rel = ring.related.get(hover)?.size ?? 0;
        if (rel) lines.push(`связей: ${rel}`);
        ctx.font = "500 11.5px Inter, system-ui, sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        const shown = lines.map((line) => (line.length > 64 ? `${line.slice(0, 63)}…` : line));
        const boxW = Math.max(...shown.map((line) => ctx.measureText(line).width)) + 22;
        const boxH = shown.length * 16 + 14;
        let px = sx(hover.x) + 16;
        let py = sy(hover.y) - boxH / 2;
        if (px + boxW > W - 8) px = sx(hover.x) - 16 - boxW;
        py = Math.max(8, Math.min(H - boxH - 8, py));
        ctx.globalAlpha = 0.94;
        ctx.fillStyle = "#171716";
        ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(px, py, boxW, boxH, 9);
        ctx.fill();
        ctx.stroke();
        shown.forEach((line, i) => {
          ctx.globalAlpha = i === 0 ? 1 : 0.68;
          ctx.fillStyle = i === 0 ? hover.color : "#d6d6d4";
          ctx.fillText(line, px + 11, py + 7 + i * 16);
        });
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Input: wheel zoom at cursor, drag pan, hover pick (records by angle, so the
  // band and the name are hoverable too), double-click flies to a node.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const st = stateRef.current;
    const toWorld = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      return { mx, my, x: (mx - rect.width / 2) / st.cam.k + st.cam.x, y: (my - rect.height / 2) / st.cam.k + st.cam.y };
    };
    const pick = (event: MouseEvent): RingNode | null => {
      const ring = st.ring;
      if (!ring) return null;
      const { x, y } = toWorld(event);
      const rad = Math.hypot(x, y);
      if (rad >= ring.R - 8 / st.cam.k && rad <= ring.labelR + 190) {
        const ang = Math.atan2(y, x);
        let best: RingNode | null = null;
        let bestD = ring.step * 0.6;
        for (const leaf of ring.leaves) {
          const d = Math.abs(Math.atan2(Math.sin(ang - leaf.angle), Math.cos(ang - leaf.angle)));
          if (d < bestD) {
            best = leaf;
            bestD = d;
          }
        }
        if (best) return best;
      }
      let best: RingNode | null = null;
      let bestD = 9 / st.cam.k;
      for (const n of ring.nodes) {
        if (n === ring.root || n.isLeaf) continue;
        const d = Math.hypot(n.x - x, n.y - y);
        if (d < bestD) {
          best = n;
          bestD = d;
        }
      }
      return best;
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { mx, my, x, y } = toWorld(event);
      const rect = canvas.getBoundingClientRect();
      const base = st.target ? st.target.k : st.cam.k;
      const k = Math.min(60, Math.max(0.02, base * Math.exp(-event.deltaY * 0.0016)));
      st.target = null;
      st.cam.k = k;
      st.cam.x = x - (mx - rect.width / 2) / k;
      st.cam.y = y - (my - rect.height / 2) / k;
    };
    const onDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      st.target = null;
      st.drag = { x: event.clientX, y: event.clientY, cx: st.cam.x, cy: st.cam.y };
      canvas.classList.add("is-dragging");
    };
    const onMove = (event: MouseEvent) => {
      if (st.drag) {
        st.cam.x = st.drag.cx - (event.clientX - st.drag.x) / st.cam.k;
        st.cam.y = st.drag.cy - (event.clientY - st.drag.y) / st.cam.k;
        return;
      }
      if (event.target !== canvas) {
        st.hover = null;
        return;
      }
      st.hover = pick(event);
      canvas.style.cursor = st.hover ? "pointer" : "grab";
    };
    const onUp = () => {
      st.drag = null;
      canvas.classList.remove("is-dragging");
    };
    const onDouble = (event: MouseEvent) => {
      const node = pick(event);
      if (node) flyTo(node);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    canvas.addEventListener("dblclick", onDouble);
    return () => {
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      canvas.removeEventListener("dblclick", onDouble);
    };
  }, [flyTo]);

  const total = ring?.leaves.length ?? 0;
  const matchCount = query.trim() && ring ? ring.leaves.filter((l) => l.label.toLowerCase().includes(query.trim().toLowerCase())).length : null;

  return createPortal(
    <div className="memory-graph-window" style={{ top: topOffset }} role="dialog" aria-modal="true" aria-label="Граф памяти">
      <canvas ref={canvasRef} className="memory-graph-canvas" />

      <div className="mg-panel mg-top">
        <div className="mg-row">
          <span className="mg-title">Граф памяти</span>
          <span className="mg-stat">{total} записей · {ring?.hubs.length ?? 0} разделов</span>
          <span className="mg-sep" />
          <label className="mg-search">
            <Search className="w-3.5 h-3.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && ring) {
                  const q = query.trim().toLowerCase();
                  const hit = ring.leaves.find((l) => l.label.toLowerCase().includes(q));
                  if (q && hit) flyTo(hit);
                }
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder="Найти запись"
              spellCheck={false}
            />
            {matchCount !== null ? <span className="mg-count">{matchCount}</span> : null}
          </label>
        </div>
        <div className="mg-row mg-legend">
          <button type="button" className={`mg-chip${section === null ? " is-on" : ""}`} onClick={() => setSection(null)}>
            Все
          </button>
          {ring?.sections.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`mg-chip${section === s.id ? " is-on" : ""}`}
              onClick={() => setSection(section === s.id ? null : s.id)}
            >
              <span className="mg-dot" style={{ background: s.color }} />
              {s.label}
              <span className="mg-chip-n">{s.count}</span>
            </button>
          ))}
        </div>
      </div>

      <button type="button" className="memory-graph-close" onClick={onClose} aria-label="Закрыть граф (Esc)" title="Закрыть (Esc)">
        <X className="w-4 h-4" />
      </button>

      <div className="mg-panel mg-bottom">
        <button type="button" className="mg-btn" onClick={() => zoomBy(1 / 1.4)} aria-label="Отдалить">
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button type="button" className="mg-btn mg-btn-text" onClick={fitAll}>
          Весь граф
        </button>
        <button type="button" className="mg-btn" onClick={() => zoomBy(1.4)} aria-label="Приблизить">
          <Plus className="w-3.5 h-3.5" />
        </button>
        <span className="mg-sep" />
        <button type="button" className={`mg-toggle${showLabels ? " is-on" : ""}`} onClick={() => setShowLabels((v) => !v)}>
          Подписи
        </button>
        <button type="button" className={`mg-toggle${showBand ? " is-on" : ""}`} onClick={() => setShowBand((v) => !v)}>
          Объём
        </button>
        <button type="button" className={`mg-toggle${showLinks ? " is-on" : ""}`} onClick={() => setShowLinks((v) => !v)}>
          Связи
        </button>
      </div>
    </div>,
    document.body
  );
};

export default MemoryGraph;
