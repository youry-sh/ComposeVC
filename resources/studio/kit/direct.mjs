#!/usr/bin/env node
/**
 * ComposeVC Motion Kit — DIRECTOR (montage engine).
 *
 * Turns a simple plan (what to say) into a fully timed timeline (how to cut it):
 * reading-time durations, energy curve (hook → build → peak → resolve), cuts
 * snapped to the music beat, transitions chosen by energy and never repeated,
 * camera moves alternated, long texts auto-split, themes resolved.
 *
 *   node direct.mjs plan.json [--out timeline.json]
 *   node direct.mjs --from-text script.txt [--theme noir] [--aspect 16:9] [--out plan.json]
 *       (raw text / book / long prompt → ready plan.json, then run again on it)
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name, def = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def;
};
const has = (name) => args.includes(`--${name}`);
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && !["--from-text"].includes(args[i - 1]) && args[i - 1] !== "--help"));

/* ───────────── themes ───────────── */
export const THEMES = {
  noir: { bg: "#0b0b0a", bg2: "#24211b", fg: "#f1efe8", muted: "#a29c8f", accent: "#e8c46a", grain: 0.07, vignette: 0.6 },
  mono: { bg: "#111111", bg2: "#2a2a29", fg: "#f2f2f0", muted: "#9a9a96", accent: "#ffffff", grain: 0.06, vignette: 0.55 },
  paper: { bg: "#efe9dd", bg2: "#fbf7ef", fg: "#1b1a17", muted: "#6c665b", accent: "#c8402f", grain: 0.08, vignette: 0.18, weight: 800 },
  editorial: { bg: "#f6f5f1", bg2: "#ffffff", fg: "#111111", muted: "#6f6f6b", accent: "#111111", grain: 0.04, vignette: 0.1 },
  "neon-night": { bg: "#070914", bg2: "#1b1640", fg: "#eef0ff", muted: "#8f93b8", accent: "#5ee7ff", grain: 0.07, vignette: 0.65 },
  sunset: { bg: "#140b12", bg2: "#3a1724", fg: "#fff1e8", muted: "#c79a8f", accent: "#ff8a3d", grain: 0.07, vignette: 0.6 },
  forest: { bg: "#0b120e", bg2: "#1d2b22", fg: "#eef2ea", muted: "#98a69a", accent: "#d9c38a", grain: 0.07, vignette: 0.6 },
  blueprint: { bg: "#0a1726", bg2: "#13345a", fg: "#e9f3ff", muted: "#8fb0d0", accent: "#ffd166", grain: 0.05, vignette: 0.5 },
  crimson: { bg: "#0d0707", bg2: "#2c0f10", fg: "#f7ecea", muted: "#b39591", accent: "#ff3b3b", grain: 0.08, vignette: 0.65 },
  cinema: { bg: "#050505", bg2: "#1c1a17", fg: "#f4f1ea", muted: "#a8a196", accent: "#f0e2c0", grain: 0.09, vignette: 0.7, letterbox: true },
};

const ASPECTS = {
  "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080], "4:5": [1080, 1350], "21:9": [2560, 1080],
};

/* ───────────── text helpers ───────────── */
const wordCount = (s) => String(s || "").split(/\s+/).filter(Boolean).length;
const sentences = (s) => String(s || "").replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+(?=[A-ZА-ЯЁ0-9«"“])/u).filter(Boolean);
function pickEmphasis(text, n = 1) {
  const ws = String(text || "").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}%-]+/gu, "")).filter((w) => w.length > 3);
  return ws.sort((a, b) => b.length - a.length).slice(0, n);
}

/** Long statements are split into readable beats (≤ maxWords each). */
function splitLong(scene, maxWords = 22) {
  if (!["statement", "image"].includes(scene.type) || wordCount(scene.text) <= maxWords) return [scene];
  const out = [];
  let buf = "";
  for (const s of sentences(scene.text)) {
    if (buf && wordCount(buf) + wordCount(s) > maxWords) {
      out.push(buf);
      buf = s;
    } else buf = buf ? `${buf} ${s}` : s;
  }
  if (buf) out.push(buf);
  // a single giant sentence: chop by words
  const final = [];
  for (const chunk of out) {
    const w = chunk.split(/\s+/);
    for (let i = 0; i < w.length; i += maxWords) final.push(w.slice(i, i + maxWords).join(" "));
  }
  return final.map((text, i) => ({ ...scene, text, kicker: i === 0 ? scene.kicker : undefined, emphasis: scene.emphasis?.length ? scene.emphasis : pickEmphasis(text) }));
}

/* ───────────── raw text → plan ───────────── */
export function planFromText(raw, opts = {}) {
  const blocks = String(raw || "").replace(/\r/g, "").split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const scenes = [];
  let chapter = 0;
  let title = null;
  for (let bi = 0; bi < blocks.length; bi += 1) {
    const b = blocks[bi];
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    const first = lines[0];
    if (!title) {
      title = first.replace(/^#+\s*/, "");
      const rest = lines.slice(1).join(" ");
      scenes.push({ type: "title", text: title, sub: rest ? sentences(rest)[0] : undefined, emphasis: pickEmphasis(title) });
      if (rest && sentences(rest).length > 1) scenes.push({ type: "statement", text: sentences(rest).slice(1).join(" ") });
      continue;
    }
    if (/^#{1,3}\s+/.test(first) || /^(глава|chapter|часть|part)\b/i.test(first)) {
      chapter += 1;
      scenes.push({ type: "chapter", index: chapter, text: first.replace(/^#+\s*/, "") });
      const rest = lines.slice(1).join(" ");
      if (rest) scenes.push({ type: "statement", text: rest });
      continue;
    }
    const bullets = lines.filter((l) => /^([-*•]|\d+[.)])\s+/.test(l));
    if (bullets.length >= 2) {
      const head = lines.find((l) => !/^([-*•]|\d+[.)])\s+/.test(l));
      scenes.push({ type: "list", text: head || undefined, items: bullets.map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, "")).slice(0, 6) });
      continue;
    }
    const q = b.match(/^[«"“](.+?)[»"”]\s*(?:[—-]\s*(.+))?$/s);
    if (q) {
      scenes.push({ type: "quote", text: q[1].trim(), author: q[2]?.trim() });
      continue;
    }
    const num = b.match(/(^|\s)([$€₽]?)(\d[\d\s.,]*\d|\d)\s?(%|x|×|млн|млрд|тыс|k|m|M|B)?(\s|$)/);
    if (num && wordCount(b) <= 18) {
      const value = Number(num[3].replace(/\s/g, "").replace(",", "."));
      if (Number.isFinite(value)) {
        scenes.push({ type: "stat", value, prefix: num[2] || undefined, suffix: num[4] || undefined, label: b.replace(num[0], " ").trim() });
        continue;
      }
    }
    scenes.push({ type: "statement", text: lines.join(" ") });
  }
  scenes.push({ type: "outro", text: title || "Спасибо", sub: opts.outroSub });
  return {
    title: title || "Untitled",
    format: { aspect: opts.aspect || "16:9", fps: Number(opts.fps) || 30 },
    theme: opts.theme || "noir",
    energy: opts.energy || "medium",
    bpm: Number(opts.bpm) || 100,
    sfx: true,
    scenes,
  };
}

/* ───────────── montage engine ───────────── */
const BASE = {
  title: (s) => 2.6 + wordCount(s.text) * 0.12 + (s.sub ? 0.9 : 0),
  statement: (s) => 1.3 + wordCount(s.text) * 0.3,
  quote: (s) => 1.8 + wordCount(s.text) * 0.3,
  list: (s) => 1.4 + (s.items || []).length * 0.95,
  stat: (s) => 3.0 + wordCount(s.label || s.text) * 0.15,
  image: (s) => 3.0 + wordCount(s.text) * 0.26,
  split: (s) => 3.0 + wordCount(s.text) * 0.26,
  chapter: () => 2.4,
  compare: (s) => 3.6 + (s.items || []).reduce((a, it) => a + wordCount(it.text) * 0.2, 0),
  timeline: (s) => 2.0 + (s.items || []).length * 0.9,
  grid: (s) => 3.4 + wordCount(s.text) * 0.2,
  typewriter: (s) => 1.4 + String(s.text || "").length * 0.05,
  outro: () => 3.6,
};

/** Energy curve over the film: strong hook, breath, steady build, peak ~75%, calm resolve. */
function energyAt(x) {
  if (x < 0.06) return 0.9;
  if (x < 0.2) return 0.45 + (x - 0.06) * 0.6;
  if (x < 0.75) return 0.55 + ((x - 0.2) / 0.55) * 0.45;
  if (x < 0.9) return 1.0 - ((x - 0.75) / 0.15) * 0.45;
  return 0.4;
}

const POOLS = {
  low: ["fade", "blur", "fade", "wipe"],
  mid: ["push-left", "blur", "wipe", "push-up", "bars"],
  high: ["zoom-through", "push-left", "mask-circle", "flash", "push-up"],
};
const CAMERAS_IMG = ["push-in", "drift-left", "pull-out", "drift-right", "rise"];
const CAMERAS_TXT = ["push-in", "push-in", "rise", "pull-out"];

export function direct(plan, baseDir = process.cwd()) {
  const fmt = plan.format || {};
  const [aw, ah] = ASPECTS[fmt.aspect || "16:9"] || ASPECTS["16:9"];
  const width = Number(fmt.width) || aw;
  const height = Number(fmt.height) || ah;
  const fps = Number(fmt.fps) || 30;
  const themeBase = typeof plan.theme === "string" ? THEMES[plan.theme] || THEMES.noir : { ...THEMES.noir, ...(plan.theme || {}) };
  const theme = { ...themeBase, ...(plan.themeOverrides || {}) };
  const energyMul = { calm: 1.18, medium: 1.0, high: 0.82 }[plan.energy || "medium"] || 1;
  const bpm = Number(plan.bpm) || 0;
  const beat = bpm > 0 ? 60 / bpm : 0;

  const resolveMedia = (p) => (!p ? p : /^(https?:|file:|data:)/.test(p) ? p : path.resolve(baseDir, p));
  let scenes = [];
  (plan.scenes || []).forEach((s) => {
    const sc = { ...s, type: BASE[s.type] ? s.type : s.image ? "image" : "statement" };
    if (sc.image) sc.image = resolveMedia(sc.image);
    if (Array.isArray(sc.images)) sc.images = sc.images.map(resolveMedia);
    if (!sc.emphasis && sc.text && ["statement", "title", "image", "split", "quote"].includes(sc.type)) sc.emphasis = pickEmphasis(sc.text, 1);
    scenes.push(...splitLong(sc));
  });
  if (!scenes.length) throw new Error("plan.scenes is empty");

  // durations
  let durs = scenes.map((s) => {
    const d = Number(s.duration) > 0 ? Number(s.duration) : (BASE[s.type](s) + (Number(s.hold) || 0)) * energyMul;
    return Math.min(11, Math.max(1.6, d));
  });
  const target = Number(plan.targetDuration) || 0;
  if (target > 0) {
    const k = target / durs.reduce((a, b) => a + b, 0);
    durs = durs.map((d, i) => (Number(scenes[i].duration) > 0 ? d : Math.min(14, Math.max(1.4, d * k))));
  }

  // transitions + camera
  let prevT = null;
  let camI = 0;
  const n = scenes.length;
  scenes = scenes.map((s, i) => {
    const e = energyAt(n === 1 ? 0 : i / (n - 1));
    let type = s.transition;
    if (!type) {
      if (i === 0) type = e > 0.8 && plan.energy === "high" ? "flash" : "fade";
      else if (s.type === "chapter") type = prevT === "wipe" ? "mask-circle" : "wipe";
      else if (s.type === "outro") type = "blur";
      else {
        const pool = e < 0.5 ? POOLS.low : e < 0.78 ? POOLS.mid : POOLS.high;
        const choices = pool.filter((t) => t !== prevT);
        type = choices[(i * 7 + Math.round(e * 10)) % choices.length];
      }
    }
    prevT = type;
    const tdur = type === "cut" ? 0 : Number(s.transitionDur) || (e > 0.78 ? 0.38 : e > 0.5 ? 0.55 : 0.75);
    const imgish = ["image", "split", "grid"].includes(s.type);
    const camera = s.camera || (imgish ? CAMERAS_IMG[camI++ % CAMERAS_IMG.length] : s.type === "stat" ? "static" : CAMERAS_TXT[i % CAMERAS_TXT.length]);
    return { ...s, id: s.id || `s${String(i + 1).padStart(2, "0")}`, energy: Number(e.toFixed(2)), camera, transitionIn: { type, dur: Number(tdur.toFixed(3)) } };
  });

  // timing + beat snap
  let t = 0;
  scenes.forEach((s, i) => {
    let start = t;
    if (beat && i > 0) {
      const grid = s.energy > 0.78 ? beat / 2 : beat;
      start = Math.round(start / grid) * grid;
      if (start - scenes[i - 1].start < 1.4) start += grid;
    }
    s.start = Number(start.toFixed(3));
    t = s.start + durs[i];
  });
  const duration = Number(t.toFixed(3));
  scenes.forEach((s, i) => (s.end = i < n - 1 ? scenes[i + 1].start : duration));

  return {
    version: 1,
    title: plan.title || "Untitled",
    width,
    height,
    fps,
    duration,
    theme,
    fadeIn: plan.fadeIn !== false,
    fadeOut: plan.fadeOut !== false,
    audio: {
      music: plan.music ? resolveMedia(plan.music) : null,
      musicVolume: Number(plan.musicVolume) || 0.85,
      sfx: plan.sfx !== false,
      bpm,
    },
    output: plan.output || {},
    scenes,
  };
}

/* ───────────── CLI ───────────── */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain || process.argv[1]?.endsWith("direct.mjs")) {
  try {
    if (has("help") || (!positional.length && !flag("from-text"))) {
      console.log("usage: node direct.mjs plan.json [--out timeline.json]\n       node direct.mjs --from-text script.txt [--theme noir] [--aspect 16:9] [--energy medium] [--bpm 100] [--out plan.json]");
      process.exit(0);
    }
    const fromText = flag("from-text");
    if (fromText) {
      const plan = planFromText(fs.readFileSync(fromText, "utf8"), { theme: flag("theme"), aspect: flag("aspect"), energy: flag("energy"), bpm: flag("bpm"), fps: flag("fps") });
      const out = flag("out", path.join(path.dirname(path.resolve(fromText)), "plan.json"));
      fs.writeFileSync(out, JSON.stringify(plan, null, 2));
      console.log(`plan written: ${out} (${plan.scenes.length} scenes). Review/improve it, then: node direct.mjs ${out}`);
      process.exit(0);
    }
    const planPath = path.resolve(positional[0]);
    const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
    const tl = direct(plan, path.dirname(planPath));
    const out = flag("out", path.join(path.dirname(planPath), "timeline.json"));
    fs.writeFileSync(out, JSON.stringify(tl, null, 2));
    const rows = tl.scenes.map((s) => `${s.id}  ${s.start.toFixed(2).padStart(6)}s  ${(s.end - s.start).toFixed(2).padStart(5)}s  ${s.type.padEnd(10)} ${s.transitionIn.type.padEnd(12)} ${s.camera.padEnd(11)} ${String(s.text || s.label || "").slice(0, 48)}`);
    console.log(`timeline: ${out}\n${tl.width}x${tl.height} @${tl.fps}fps · ${tl.duration.toFixed(1)}s · ${tl.scenes.length} scenes · theme ${typeof plan.theme === "string" ? plan.theme : "custom"}\n\nid   start   dur   type       transition   camera      text\n${rows.join("\n")}`);
  } catch (e) {
    console.error(`direct.mjs error: ${e.message}`);
    process.exit(1);
  }
}
