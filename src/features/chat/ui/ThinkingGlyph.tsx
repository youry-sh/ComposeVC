import React, { useEffect, useRef } from "react";

/**
 * Pixel-grid asterisk that "thinks": eight arms breathe in a wave around the
 * centre while 0 / 1 / * sparks flicker along the edges and the arm tips
 * briefly decode into digits. Canvas, ~30 fps, paused while the tab is hidden,
 * static frame under prefers-reduced-motion.
 */
type ThinkingGlyphProps = {
  /** CSS pixel size of the square canvas. */
  size?: number;
  /** Cells per side (odd numbers keep the centre on a cell). */
  grid?: number;
  /** Draw the digit sparks (off for tiny rail glyphs). */
  digits?: boolean;
  className?: string;
};

const CHARS = ["0", "1", "1", "0", "*", "·"];
const ARMS = 8;

function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export const ThinkingGlyph: React.FC<ThinkingGlyphProps> = ({
  size = 36,
  grid = 15,
  digits = true,
  className,
}) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const reduce = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    const cell = size / grid;
    const half = (grid - 1) / 2;
    const maxLen = half + 0.2;
    const gap = cell >= 2.4 ? Math.max(0.5, cell * 0.12) : 0;
    const fontPx = Math.max(5, cell * 1.35);
    const seed = Math.floor(Math.random() * 1000);

    const draw = (now: number) => {
      const t = now / 1000;
      ctx.clearRect(0, 0, size, size);
      const rot = reduce ? 0 : t * 0.22;
      const lens: number[] = [];
      for (let k = 0; k < ARMS; k++) {
        const wave = reduce ? 0.8 : 0.5 + 0.5 * Math.sin(t * 2.4 - k * 0.785);
        const jitter = 0.85 + 0.15 * Math.sin(k * 2.3 + seed);
        lens.push(maxLen * jitter * (0.55 + 0.45 * wave));
      }
      const tick = Math.floor(t * 7);
      if (digits) {
        ctx.font = `600 ${fontPx}px ui-monospace, "JetBrains Mono", Consolas, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
      }

      for (let gy = 0; gy < grid; gy++) {
        for (let gx = 0; gx < grid; gx++) {
          const x = gx - half;
          const y = gy - half;
          const r = Math.hypot(x, y);
          const th = Math.atan2(y, x);
          let inside = r <= 1.25;
          let edge = false;
          let tip = 0;
          if (!inside) {
            for (let k = 0; k < ARMS; k++) {
              const a = rot + (k * Math.PI) / 4;
              const along = r * Math.cos(th - a);
              if (along <= 0) continue;
              const d = Math.abs(r * Math.sin(th - a));
              const len = lens[k];
              const w = 0.95 - 0.35 * Math.min(1, along / len);
              if (along <= len && d <= w) {
                inside = true;
                tip = along / len;
                break;
              }
              if (along <= len + 1.6 && d <= w + 1.1) edge = true;
            }
          }
          const cx = gx * cell;
          const cy = gy * cell;
          const idx = gy * grid + gx;
          if (inside) {
            // Arm tips "decode": a cell flips into a digit for a moment.
            if (digits && !reduce && tip > 0.55 && hash(idx + seed, tick) > 0.93) {
              ctx.fillStyle = "rgba(209, 209, 208, 0.95)";
              ctx.fillText(CHARS[Math.floor(hash(idx, tick + 7) * CHARS.length)], cx + cell / 2, cy + cell / 2 + 0.5);
              continue;
            }
            const alpha = 0.78 + 0.22 * (1 - tip);
            ctx.fillStyle = `rgba(231, 231, 230, ${alpha.toFixed(3)})`;
            ctx.fillRect(cx + gap / 2, cy + gap / 2, cell - gap, cell - gap);
          } else if (edge && digits && !reduce) {
            const h = hash(idx * 3 + seed, tick);
            if (h > 0.82) {
              ctx.fillStyle = `rgba(184, 184, 183, ${(0.35 + (h - 0.82) * 3).toFixed(3)})`;
              ctx.fillText(CHARS[Math.floor(hash(idx, tick + 3) * CHARS.length)], cx + cell / 2, cy + cell / 2 + 0.5);
            }
          }
        }
      }
    };

    let raf = 0;
    let last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || now - last < 15) return;
      last = now;
      draw(now);
    };
    if (reduce) draw(0);
    else raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [size, grid, digits]);

  return (
    <canvas
      ref={ref}
      className={`thinking-glyph-canvas${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      aria-hidden
    />
  );
};

export default ThinkingGlyph;
