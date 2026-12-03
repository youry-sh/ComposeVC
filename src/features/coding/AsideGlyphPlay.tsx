import React, { useEffect, useRef } from "react";

/**
 * The Thinking glyph, alive at the bottom of the right panel. A pixel asterisk
 * that plays on its own: hops with squash & dust, spins up into the air,
 * bursts into pixels and digits and snaps back, wanders leaving a trail, rests
 * breathing. Arm proportions and the order of moods are random per mount, so
 * every session it behaves a little differently. Click it to make it burst;
 * poke it with the cursor and it jumps away.
 */

type Cell = { hx: number; hy: number; arm: number; dist: number; ox: number; oy: number; vx: number; vy: number; ch: string | null };
type Dust = { x: number; y: number; vx: number; vy: number; life: number; ch: string | null };
type Mode = "hop" | "spin" | "scatter" | "wander" | "rest";

const HALF = 5;
const ARMS = 8;
const CELL = 3;
const R = HALF * CELL + 2;
const DIGITS = ["0", "1", "*"];
const BODY = "#e4e3dc";
const DIM = "#a9a8a0";
const FONT = '600 7px ui-monospace, "JetBrains Mono", Consolas, monospace';
const WEIGHTS: [Mode, number][] = [
  ["hop", 3],
  ["spin", 2],
  ["scatter", 2],
  ["wander", 2],
  ["rest", 1],
];

const pick = () => DIGITS[Math.floor(Math.random() * DIGITS.length)];

const AsideGlyphPlay: React.FC = () => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

    let W = 0;
    let H = 0;
    const armBase = Array.from({ length: ARMS }, () => 0.7 + Math.random() * 0.3);
    const phase = Math.random() * Math.PI * 2;

    const cells: Cell[] = [];
    for (let gy = -HALF; gy <= HALF; gy += 1) {
      for (let gx = -HALF; gx <= HALF; gx += 1) {
        const r = Math.hypot(gx, gy);
        const th = Math.atan2(gy, gx);
        if (r <= 1.2) {
          cells.push({ hx: gx, hy: gy, arm: -1, dist: 0, ox: 0, oy: 0, vx: 0, vy: 0, ch: null });
          continue;
        }
        for (let k = 0; k < ARMS; k += 1) {
          const a = (k * Math.PI) / 4;
          const along = r * Math.cos(th - a);
          const d = Math.abs(r * Math.sin(th - a));
          if (along > 0 && along <= HALF + 0.3 && d <= 0.75) {
            cells.push({ hx: gx, hy: gy, arm: k, dist: along, ox: 0, oy: 0, vx: 0, vy: 0, ch: null });
            break;
          }
        }
      }
    }

    const dust: Dust[] = [];
    const g = { x: 0, y: 0, vx: 0, vy: 0, rot: 0, rotV: 0, sx: 1, sy: 1, tx: 0, ty: 0 };
    let mode: Mode = "rest";
    let modeLeft = 40;
    let frame = 0;
    let started = false;

    const floorY = () => H - 10 - R;
    const puff = (x: number, y: number, n: number, spread = 2.2) => {
      for (let i = 0; i < n; i += 1) {
        dust.push({
          x: x + (Math.random() - 0.5) * R * 1.4,
          y,
          vx: (Math.random() - 0.5) * spread,
          vy: -Math.random() * 1.6,
          life: 1,
          ch: Math.random() < 0.25 ? pick() : null,
        });
      }
    };

    const enter = (next: Mode) => {
      mode = next;
      modeLeft = 70 + Math.floor(Math.random() * 90);
      if (next === "scatter") {
        modeLeft = 70;
        for (const c of cells) {
          const ang = c.arm < 0 ? Math.random() * Math.PI * 2 : Math.atan2(c.hy, c.hx) + (Math.random() - 0.5) * 0.8;
          const sp = 2 + Math.random() * 3.5;
          c.vx = Math.cos(ang) * sp;
          c.vy = Math.sin(ang) * sp;
          c.ch = Math.random() < 0.3 ? pick() : null;
        }
      }
      if (next === "wander") {
        g.tx = R + Math.random() * Math.max(1, W - 2 * R);
        g.ty = R + Math.random() * Math.max(1, floorY() - R);
      }
      if (next === "spin") g.vy = -4;
    };
    const chooseNext = () => {
      const pool = WEIGHTS.filter(([m]) => m !== mode);
      const total = pool.reduce((s, [, w]) => s + w, 0);
      let roll = Math.random() * total;
      for (const [m, w] of pool) {
        roll -= w;
        if (roll <= 0) return enter(m);
      }
      enter("hop");
    };

    const step = (t: number) => {
      frame += 1;
      const fy = floorY();
      const onGround = g.y >= fy - 0.5;

      if (mode === "hop") {
        g.vy += 0.6;
        if (onGround && g.vy >= 0 && Math.random() < 0.09) {
          g.vy = -(6 + Math.random() * 5);
          g.vx = (Math.random() - 0.5) * 5;
          g.rotV += (Math.random() - 0.5) * 0.35;
          g.sx = 0.8;
          g.sy = 1.25;
        }
      } else if (mode === "spin") {
        g.vy += (H * 0.42 - g.y) * 0.02;
        g.vy *= 0.9;
        g.vx += (W / 2 - g.x) * 0.004;
        g.rotV = Math.min(0.42, g.rotV + 0.02);
        if (frame % 4 === 0) puff(g.x, g.y + R * 0.6, 1, 1.2);
      } else if (mode === "wander") {
        if (frame % 45 === 0) {
          g.tx = R + Math.random() * Math.max(1, W - 2 * R);
          g.ty = R + Math.random() * Math.max(1, fy - R);
        }
        g.vx += (g.tx - g.x) * 0.006;
        g.vy += (g.ty - g.y) * 0.006;
        g.vx *= 0.9;
        g.vy *= 0.9;
        g.rotV += g.vx * 0.004;
        if (frame % 3 === 0) dust.push({ x: g.x, y: g.y, vx: 0, vy: 0.2, life: 0.8, ch: Math.random() < 0.3 ? pick() : null });
      } else {
        // rest + scatter: settle on the floor
        g.vy += 0.6;
        g.vx += (W / 2 - g.x) * 0.003;
      }

      g.x += g.vx;
      g.y += g.vy;
      if (g.y > fy) {
        if (g.vy > 3) {
          g.sx = 1 + Math.min(0.4, g.vy * 0.04);
          g.sy = 1 - Math.min(0.35, g.vy * 0.035);
          puff(g.x, fy + R, 4 + Math.floor(g.vy / 2));
        }
        g.y = fy;
        g.vy = 0;
        g.vx *= 0.82;
      }
      if (g.y < R) {
        g.y = R;
        g.vy = Math.abs(g.vy) * 0.5;
      }
      if (g.x < R) {
        g.x = R;
        g.vx = Math.abs(g.vx) * 0.8;
      } else if (g.x > W - R) {
        g.x = W - R;
        g.vx = -Math.abs(g.vx) * 0.8;
      }
      g.rot += g.rotV;
      if (mode !== "spin") g.rotV *= 0.95;
      if (mode !== "spin" && Math.abs(g.rotV) < 0.01) {
        // snap rotation home to the nearest 45°
        const target = Math.round(g.rot / (Math.PI / 4)) * (Math.PI / 4);
        g.rot += (target - g.rot) * 0.1;
      }
      g.sx += (1 - g.sx) * 0.18;
      g.sy += (1 - g.sy) * 0.18;

      const freeFly = mode === "scatter" && modeLeft > 48;
      for (const c of cells) {
        if (freeFly) {
          c.vy += 0.08;
          c.vx *= 0.94;
          c.vy *= 0.94;
        } else {
          c.vx += -c.ox * 0.08;
          c.vy += -c.oy * 0.08;
          c.vx *= 0.78;
          c.vy *= 0.78;
          if (c.ch && Math.abs(c.ox) + Math.abs(c.oy) < 1.5) c.ch = null;
        }
        c.ox += c.vx;
        c.oy += c.vy;
      }

      for (let i = dust.length - 1; i >= 0; i -= 1) {
        const d = dust[i];
        d.x += d.vx;
        d.y += d.vy;
        d.vy += 0.06;
        d.vx *= 0.96;
        d.life -= 0.03;
        if (d.life <= 0 || d.y > H) dust.splice(i, 1);
      }

      modeLeft -= 1;
      if (modeLeft <= 0) chooseNext();
      return t;
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      ctx.font = FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // floor hairline + pixel shadow
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(241, 241, 240, 0.05)";
      ctx.fillRect(8, H - 9, W - 16, 1);
      const lift = Math.max(0, floorY() - g.y);
      const shadowW = Math.max(6, R * 1.6 - lift * 0.35);
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.max(0.08, 0.35 - lift * 0.004).toFixed(3)})`;
      for (let sx = -shadowW / 2; sx < shadowW / 2; sx += 3) ctx.fillRect(g.x + sx, H - 11, 2, 2);

      const lens: number[] = [];
      const speed = mode === "spin" ? 6 : 2.4;
      for (let k = 0; k < ARMS; k += 1) {
        lens.push(HALF * armBase[k] * (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * speed - k * 0.785 + phase))));
      }
      const cos = Math.cos(g.rot);
      const sin = Math.sin(g.rot);
      const tick = Math.floor(t * 7);

      for (const c of cells) {
        if (c.arm >= 0 && c.dist > lens[c.arm] + 0.4 && !c.ch) continue;
        const lx = c.hx * CELL * g.sx;
        const ly = c.hy * CELL * g.sy;
        const px = g.x + lx * cos - ly * sin + c.ox;
        const py = g.y + lx * sin + ly * cos + c.oy;
        if (c.ch) {
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = DIM;
          ctx.fillText(c.ch, px, py);
          continue;
        }
        const tip = c.arm >= 0 && c.dist > lens[c.arm] - 1;
        if (tip && ((c.hx * 31 + c.hy * 17 + tick) % 23 === 0)) {
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = DIM;
          ctx.fillText(pick(), px, py);
          continue;
        }
        ctx.globalAlpha = c.arm < 0 ? 1 : 0.92 - (c.dist / HALF) * 0.25;
        ctx.fillStyle = BODY;
        ctx.fillRect(px - CELL / 2 + 0.3, py - CELL / 2 + 0.3, CELL - 0.6, CELL - 0.6);
      }

      for (const d of dust) {
        ctx.globalAlpha = Math.max(0, d.life) * 0.6;
        ctx.fillStyle = d.ch ? DIM : BODY;
        if (d.ch) ctx.fillText(d.ch, d.x, d.y);
        else ctx.fillRect(d.x, d.y, 1.4, 1.4);
      }
      ctx.globalAlpha = 1;
    };

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.round(rect.width);
      H = Math.round(rect.height);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!started) {
        started = true;
        g.x = R + Math.random() * Math.max(1, W - 2 * R);
        g.y = R;
        chooseNext();
      }
      if (reduce) {
        g.x = W / 2;
        g.y = floorY();
        draw(0);
      }
    };

    const local = (e: PointerEvent | MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { mx: e.clientX - rect.left, my: e.clientY - rect.top };
    };
    const onClick = (e: MouseEvent) => {
      if (reduce) return;
      const { mx, my } = local(e);
      if (Math.hypot(mx - g.x, my - g.y) < R + 14) enter("scatter");
      else {
        enter("hop");
        g.vx += (mx - g.x) * 0.05;
        g.vy = -8;
      }
    };
    const onMove = (e: PointerEvent) => {
      if (reduce || mode === "scatter") return;
      const { mx, my } = local(e);
      const d = Math.hypot(mx - g.x, my - g.y);
      if (d < R + 6) {
        g.vx += ((g.x - mx) / (d || 1)) * 3;
        g.vy -= 5;
        g.rotV += (Math.random() - 0.5) * 0.4;
        if (mode === "rest") enter("hop");
      }
    };

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    if (observer && canvas.parentElement) observer.observe(canvas.parentElement);
    resize();
    canvas.addEventListener("click", onClick);
    canvas.addEventListener("pointermove", onMove);

    // Physics runs on a fixed 30 Hz step; drawing runs every frame (60 fps)
    // with the glyph position/rotation interpolated between steps.
    let raf = 0;
    let last = 0;
    let acc = 0;
    const STEP = 1000 / 30;
    const prev = { x: 0, y: 0, rot: 0 };
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || !W) {
        last = now;
        return;
      }
      acc += Math.min(250, now - (last || now));
      last = now;
      while (acc >= STEP) {
        prev.x = g.x;
        prev.y = g.y;
        prev.rot = g.rot;
        step(now / 1000);
        acc -= STEP;
      }
      const a = acc / STEP;
      const cur = { x: g.x, y: g.y, rot: g.rot };
      g.x = prev.x + (cur.x - prev.x) * a;
      g.y = prev.y + (cur.y - prev.y) * a;
      g.rot = prev.rot + (cur.rot - prev.rot) * a;
      draw(now / 1000);
      g.x = cur.x;
      g.y = cur.y;
      g.rot = cur.rot;
    };
    if (!reduce) raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      canvas.removeEventListener("click", onClick);
      canvas.removeEventListener("pointermove", onMove);
    };
  }, []);

  return (
    <section className="aside-play" aria-hidden>
      <canvas ref={ref} className="aside-play-canvas" />
    </section>
  );
};

export default AsideGlyphPlay;
