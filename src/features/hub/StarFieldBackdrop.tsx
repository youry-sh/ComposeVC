import React, { memo, useEffect, useRef } from "react";

/**
 * Backdrop in the style of the Thinking glyph: a quiet field of pixel stars,
 * tiny pixel crosses and stray 0 / 1 / * digits. Moving the mouse leaves small
 * pixel asterisks that hold for a beat and then crumble apart, a few pixels
 * turning into digits on the way. Warm gray, low alpha, ~30 fps.
 */

interface StarFieldBackdropProps {
  dim?: boolean;
}

type Star = { x: number; y: number; kind: 0 | 1 | 2; ch: string; a: number; phase: number; speed: number };
type Px = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  fade: number;
  size: number;
  ch: string | null;
  hold: number;
};

const MAX_STARS = 240;
const MAX_PX = 520;
const DENSITY = 1 / 8000;
const DIGITS = ["0", "1", "*"];
const STAR_COLOR = "#cfcec6";
const PX_COLOR = "#e4e3dc";
const FONT = '600 8px ui-monospace, "JetBrains Mono", Consolas, monospace';

const pick = () => DIGITS[Math.floor(Math.random() * DIGITS.length)];

const StarFieldBackdrop: React.FC<StarFieldBackdropProps> = memo(({ dim = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let stars: Star[] = [];
    const pixels: Px[] = [];
    let rafId = 0;
    let lastFrame = 0;
    let lastSpawn = { x: -999, y: -999, t: 0 };

    const build = () => {
      const count = Math.round(Math.min(MAX_STARS, Math.max(60, width * height * DENSITY)));
      stars = Array.from({ length: count }, () => {
        const roll = Math.random();
        return {
          x: Math.round(Math.random() * width),
          y: Math.round(Math.random() * height),
          kind: (roll < 0.72 ? 0 : roll < 0.93 ? 1 : 2) as Star["kind"],
          ch: pick(),
          a: 0.12 + Math.random() * 0.3,
          phase: Math.random() * Math.PI * 2,
          speed: 0.25 + Math.random() * 0.75,
        };
      });
    };

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return;
      const nextW = Math.round(rect.width);
      const nextH = Math.round(rect.height);
      const nextDpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (nextW === width && nextH === height && nextDpr === dpr) return;
      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      build();
    };

    let lastPaint = 0;
    const paint = (time: number) => {
      if (!width || !height) return;
      // physics tuned per 30 fps frame; k keeps the speed identical at 60 fps
      const k = lastPaint ? Math.min(3, (time - lastPaint) / (1000 / 30)) : 1;
      lastPaint = time;
      const t = time / 1000;
      ctx.clearRect(0, 0, width, height);
      ctx.font = FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Field: pixel stars, pixel crosses, digits.
      ctx.fillStyle = STAR_COLOR;
      for (const s of stars) {
        const twinkle = 0.55 + 0.45 * Math.sin(t * s.speed + s.phase);
        ctx.globalAlpha = Math.max(0.03, s.a * twinkle * 0.55);
        if (s.kind === 0) {
          ctx.fillRect(s.x, s.y, 1.5, 1.5);
        } else if (s.kind === 1) {
          ctx.fillRect(s.x, s.y, 1.2, 1.2);
          ctx.fillRect(s.x - 1.6, s.y, 1.2, 1.2);
          ctx.fillRect(s.x + 1.6, s.y, 1.2, 1.2);
          ctx.fillRect(s.x, s.y - 1.6, 1.2, 1.2);
          ctx.fillRect(s.x, s.y + 1.6, 1.2, 1.2);
        } else {
          if (!reducedMotion && Math.random() < 0.004) s.ch = pick();
          ctx.globalAlpha *= 0.8;
          ctx.fillText(s.ch, s.x, s.y);
        }
      }

      // Cursor asterisks: hold, then crumble and drift down.
      ctx.fillStyle = PX_COLOR;
      for (let i = pixels.length - 1; i >= 0; i -= 1) {
        const p = pixels[i];
        if (p.hold > 0) {
          p.hold -= k;
        } else {
          p.x += p.vx * k;
          p.y += p.vy * k;
          p.vx *= Math.pow(0.965, k);
          p.vy = p.vy * Math.pow(0.965, k) + 0.008 * k;
          p.life -= p.fade * k;

        }
        if (p.life <= 0) {
          pixels.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.max(0, p.life) * 0.5;
        if (p.ch) ctx.fillText(p.ch, p.x, p.y);
        else ctx.fillRect(p.x, p.y, p.size, p.size);
      }

      ctx.globalAlpha = 1;
    };

    /** A small pixel asterisk (like the Thinking glyph) that will crumble. */
    const burst = (cx: number, cy: number) => {
      if (pixels.length > MAX_PX) return;
      const cell = 1.3;
      const len = 2 + Math.floor(Math.random() * 2);
      const rot = Math.random() < 0.5 ? 0 : Math.PI / 8;
      const seen = new Set<string>();
      const add = (gx: number, gy: number, dist: number) => {
        const key = `${gx},${gy}`;
        if (seen.has(key)) return;
        seen.add(key);
        const ang = gx === 0 && gy === 0 ? Math.random() * Math.PI * 2 : Math.atan2(gy, gx);
        const speed = 0.12 + dist * 0.08 + Math.random() * 0.12;
        pixels.push({
          x: cx + gx * cell,
          y: cy + gy * cell,
          vx: Math.cos(ang) * speed + (Math.random() - 0.5) * 0.2,
          vy: Math.sin(ang) * speed + (Math.random() - 0.5) * 0.2,
          life: 1,
          fade: 0.03 + Math.random() * 0.03,
          size: 1.1,
          ch: null,
          hold: 3 + Math.floor(Math.random() * 3),
        });
      };
      add(0, 0, 0);
      for (let k = 0; k < 8; k += 1) {
        const a = rot + (k * Math.PI) / 4;
        const armLen = k % 2 === 0 ? len : len - 1;
        for (let s = 1; s <= armLen; s += 1) add(Math.round(Math.cos(a) * s), Math.round(Math.sin(a) * s), s);
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (reducedMotion) return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (x < 0 || y < 0 || x > width || y > height) return;
      const now = performance.now();
      const moved = Math.hypot(x - lastSpawn.x, y - lastSpawn.y);
      if (moved < 90 && !(moved > 20 && now - lastSpawn.t > 400)) return;
      lastSpawn = { x, y, t: now };
      burst(x, y);
    };

    resize();
    paint(performance.now());

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            resize();
            if (reducedMotion) paint(performance.now());
          })
        : null;
    if (observer && canvas.parentElement) observer.observe(canvas.parentElement);

    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const FRAME_MS = 1000 / 60;
    const loop = (now: number) => {
      rafId = window.requestAnimationFrame(loop);
      if (document.hidden) return;
      if (now - lastFrame < FRAME_MS - 1) return;
      lastFrame = now;
      paint(now);
    };
    rafId = window.requestAnimationFrame(loop);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, []);

  return (
    <div className="coding-cubes" data-dim={dim ? "true" : "false"} aria-hidden="true">
      <canvas ref={canvasRef} className="coding-cubes-canvas" />
    </div>
  );
});

export default StarFieldBackdrop;
