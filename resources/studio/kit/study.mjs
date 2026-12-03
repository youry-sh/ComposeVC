#!/usr/bin/env node
/**
 * ComposeVC Motion Kit — FRAME STUDY.
 * Learn from any video (a reference you like, or your own render for QA):
 * format, cut list, average shot length, and a contact sheet of key frames
 * (evenly spaced + first frame after every cut) to open with read_image.
 *
 *   node study.mjs video.mp4 [--out dir] [--frames 12] [--threshold 0.32]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const flag = (n, d = null) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] != null ? args[i + 1] : d;
};
const video = args.find((a) => !a.startsWith("--") && fs.existsSync(a));
if (!video) {
  console.log("usage: node study.mjs video.mp4 [--out dir] [--frames 12] [--threshold 0.32]");
  process.exit(1);
}
const run = (bin, a) => spawnSync(bin, a, { encoding: "utf8", maxBuffer: 1 << 27 });
const out = path.resolve(flag("out", path.join(path.dirname(path.resolve(video)), `study_${path.parse(video).name}`)));
fs.mkdirSync(out, { recursive: true });

const probe = JSON.parse(run("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", video]).stdout || "{}");
const v = (probe.streams || []).find((s) => s.codec_type === "video") || {};
const a = (probe.streams || []).find((s) => s.codec_type === "audio");
const dur = Number(probe.format?.duration || v.duration || 0);
const [fn, fd] = String(v.avg_frame_rate || "0/1").split("/").map(Number);
const fps = fd ? fn / fd : 0;

const th = Number(flag("threshold", 0.32));
const sc = run("ffmpeg", ["-hide_banner", "-i", video, "-vf", `select='gt(scene,${th})',showinfo`, "-an", "-f", "null", "-"]);
const cuts = [...String(sc.stderr).matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t > 0.2);
const shots = [0, ...cuts, dur];
const lens = shots.slice(1).map((t, i) => t - shots[i]).filter((x) => x > 0);
const asl = lens.length ? lens.reduce((s, x) => s + x, 0) / lens.length : dur;

const N = Number(flag("frames", 12));
const times = new Set();
for (let i = 0; i < N; i += 1) times.add(Number(((dur * (i + 0.5)) / N).toFixed(2)));
cuts.slice(0, 16).forEach((c) => times.add(Number(Math.min(dur - 0.05, c + 0.12).toFixed(2))));
const sorted = [...times].sort((x, y) => x - y);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-study-"));
sorted.forEach((t, i) => {
  run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(t), "-i", video, "-frames:v", "1", "-vf",
    `scale=480:-2,drawtext=text='${t.toFixed(1)}s':x=8:y=8:fontsize=18:fontcolor=white:box=1:boxcolor=0x000000AA`, path.join(tmp, `f_${String(i).padStart(3, "0")}.png`)]);
});
const cols = 4;
const sheet = path.join(out, "contact.png");
run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-framerate", "1", "-i", path.join(tmp, "f_%03d.png"), "-vf",
  `tile=${cols}x${Math.ceil(sorted.length / cols)}:padding=8:margin=8:color=0x101010`, "-frames:v", "1", sheet]);
sorted.forEach((t, i) => {
  const src = path.join(tmp, `f_${String(i).padStart(3, "0")}.png`);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(out, `frame_${t.toFixed(1)}s.png`));
});
fs.rmSync(tmp, { recursive: true, force: true });

const report = {
  file: path.resolve(video),
  resolution: `${v.width}x${v.height}`,
  fps: Number(fps.toFixed(3)),
  duration: Number(dur.toFixed(2)),
  pixFmt: v.pix_fmt,
  colorSpace: v.color_space || "unset",
  audio: a ? `${a.codec_name} ${a.sample_rate}Hz ${a.channels}ch` : "none",
  cuts: cuts.map((c) => Number(c.toFixed(2))),
  shots: lens.length,
  averageShotLength: Number(asl.toFixed(2)),
  contactSheet: sheet,
};
fs.writeFileSync(path.join(out, "study.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log(`\nOpen ${sheet} with read_image. Check: legible type, nothing clipped, contrast, rhythm (ASL ${asl.toFixed(1)}s), no empty or black frames.`);
