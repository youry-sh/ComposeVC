#!/usr/bin/env node
/**
 * ComposeVC Motion Kit — RENDERER.
 * Renders timeline.json frame-by-frame in headless Chrome/Chromium/Edge (DevTools
 * protocol, no npm deps), encodes with ffmpeg, builds the soundtrack (music + auto
 * whooshes on transitions + low hits on titles), loudness-normalises to -14 LUFS.
 *
 *   node render.mjs timeline.json [--out renders/final.mp4]
 *   node render.mjs timeline.json --preview            # one still per scene + contact sheet (fast QA)
 *   node render.mjs timeline.json --from 10 --to 18    # render only a range
 * Options: --crf 18 --encoder libx264|h264_nvenc|hevc_nvenc --quality 92 --no-audio --chrome <path>
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const KIT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n, d = null) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] != null && !String(args[i + 1]).startsWith("--") ? args[i + 1] : d;
};
const has = (n) => args.includes(`--${n}`);
const tlPath = args.find((a) => !a.startsWith("--") && a.endsWith(".json"));
if (!tlPath) {
  console.log("usage: node render.mjs timeline.json [--out file.mp4] [--preview] [--from s --to s] [--crf 18] [--encoder libx264]");
  process.exit(1);
}
const tlFile = path.resolve(tlPath);
const tl = JSON.parse(fs.readFileSync(tlFile, "utf8"));
const W = tl.width;
const H = tl.height;
const FPS = tl.fps || 30;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-render-"));
const log = (...m) => console.log("[render]", ...m);

/* ── media paths → file:// URLs ── */
const toUrl = (p) => (!p ? p : /^(https?:|file:|data:)/.test(p) ? p : pathToFileURL(path.resolve(path.dirname(tlFile), p)).href);
for (const s of tl.scenes) {
  if (s.image) s.image = toUrl(s.image);
  if (Array.isArray(s.images)) s.images = s.images.map(toUrl);
}
const htmlFile = path.join(tmp, "comp.html");
fs.writeFileSync(
  htmlFile,
  `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="stage"></div>
<script>window.__TIMELINE__=${JSON.stringify(tl).replace(/</g, "\\u003c")};</script>
<script src="${pathToFileURL(path.join(KIT, "engine.js")).href}"></script></body></html>`
);

/* ── find a browser ── */
function findBrowser() {
  const env = flag("chrome") || process.env.CVC_CHROME || process.env.CHROME_PATH;
  const home = os.homedir();
  const c = [
    env,
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/snap/bin/chromium", `${home}/.local/bin/google-chrome`, "/usr/bin/microsoft-edge", "/opt/google/chrome/chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe` : null,
  ].filter(Boolean);
  // a launcher script may exist while its target is gone — only accept binaries that actually run
  const works = (p) => {
    if (!p || !fs.existsSync(p)) return false;
    if (process.platform === "win32") return true;
    const r = spawnSync(p, ["--version"], { encoding: "utf8", timeout: 15000 });
    return r.status === 0;
  };
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome", "microsoft-edge"]) {
    const r = spawnSync(process.platform === "win32" ? "where" : "which", [name], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) c.push(r.stdout.trim().split(/\r?\n/)[0]);
  }
  for (const p of c) if (works(p)) return p;
  return null;
}

/* ── tiny CDP client ── */
class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ws.onmessage = (m) => {
      const d = JSON.parse(typeof m.data === "string" ? m.data : m.data.toString());
      if (d.id && this.pending.has(d.id)) {
        const { res, rej } = this.pending.get(d.id);
        this.pending.delete(d.id);
        d.error ? rej(new Error(d.error.message)) : res(d.result);
      }
    };
  }
  open() {
    return new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
}

async function launch() {
  const bin = findBrowser();
  if (!bin) throw new Error("No Chrome/Chromium/Edge found. Install Google Chrome or set CVC_CHROME=/path/to/chrome");
  const proc = spawn(bin, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${path.join(tmp, "profile")}`,
    "--allow-file-access-from-files", "--hide-scrollbars", "--mute-audio", "--no-first-run", "--no-default-browser-check",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--force-color-profile=srgb",
    `--window-size=${W},${H}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((res, rej) => {
    let buf = "";
    const to = setTimeout(() => rej(new Error("browser did not start in 20s")), 20000);
    proc.stderr.on("data", (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(to); res(m[1]); }
    });
    proc.on("exit", (c) => rej(new Error(`browser exited (${c}): ${buf.slice(-400)}`)));
  });
  const cdp = new CDP(wsUrl);
  await cdp.open();
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p) => cdp.send(m, p, sessionId);
  await S("Page.enable");
  await S("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await S("Page.navigate", { url: pathToFileURL(htmlFile).href });
  for (let i = 0; i < 600; i += 1) {
    const r = await S("Runtime.evaluate", { expression: "window.__cvcReady === true", returnByValue: true });
    if (r.result?.value === true) break;
    await new Promise((x) => setTimeout(x, 50));
    if (i === 599) throw new Error("composition did not become ready (check image paths)");
  }
  return {
    async shot(t, format = "jpeg") {
      await S("Runtime.evaluate", { expression: `window.__cvc.seek(${t.toFixed(5)})`, awaitPromise: true });
      const r = await S("Page.captureScreenshot", { format, quality: format === "jpeg" ? Number(flag("quality", 92)) : undefined, optimizeForSpeed: true, captureBeyondViewport: false, clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
      return Buffer.from(r.data, "base64");
    },
    close() { try { proc.kill("SIGKILL"); } catch { /* */ } },
  };
}

const ff = (a, opts = {}) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", ...a], { encoding: "utf8", maxBuffer: 1 << 26, ...opts });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr?.slice(-800)}`);
  return r;
};

/* ── soundtrack ── */
function buildAudio(dur, out) {
  const A = tl.audio || {};
  const events = [];
  if (A.sfx !== false) {
    tl.scenes.forEach((s, i) => {
      const ty = s.transitionIn?.type;
      if (i > 0 && ty && !["cut", "fade"].includes(ty)) events.push({ kind: "whoosh", at: Math.max(0, s.start - 0.18), vol: ty === "zoom-through" || ty === "flash" ? 0.9 : 0.6 });
      if (["title", "chapter", "stat", "outro"].includes(s.type)) events.push({ kind: "hit", at: s.start + (s.transitionIn?.dur || 0) * 0.6, vol: 0.8 });
    });
  }
  const inputs = ["-f", "lavfi", "-t", String(dur), "-i", "anullsrc=r=48000:cl=stereo"];
  const parts = ["[0:a]anull[base]"];
  const mix = ["[base]"];
  let idx = 1;
  if (A.music && fs.existsSync(A.music)) {
    inputs.push("-stream_loop", "-1", "-i", A.music);
    parts.push(`[${idx}:a]atrim=0:${dur},asetpts=N/SR/TB,aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, dur - 2.5)}:d=2.5,volume=${A.musicVolume || 0.85}[mus]`);
    mix.push("[mus]");
    idx += 1;
  }
  const whoosh = path.join(tmp, "whoosh.wav");
  const hit = path.join(tmp, "hit.wav");
  if (events.length) {
    ff(["-y", "-f", "lavfi", "-i", "anoisesrc=d=0.9:c=pink:a=0.7:r=48000", "-af", "highpass=f=320,lowpass=f=5200,afade=t=in:d=0.5:curve=exp,afade=t=out:st=0.5:d=0.4,volume=0.55,aformat=channel_layouts=stereo", whoosh]);
    ff(["-y", "-f", "lavfi", "-i", "sine=f=48:d=1.1:r=48000", "-f", "lavfi", "-i", "anoisesrc=d=0.08:c=brown:a=0.5:r=48000", "-filter_complex", "[0]afade=t=out:d=1.1:curve=exp,volume=1.4[a];[1]volume=0.6[b];[a][b]amix=inputs=2:normalize=0,aformat=channel_layouts=stereo", hit]);
    const ev = events.slice(0, 80);
    inputs.push("-i", whoosh, "-i", hit);
    const wi = idx, hi = idx + 1;
    const ws = ev.filter((e) => e.kind === "whoosh");
    const hs = ev.filter((e) => e.kind === "hit");
    if (ws.length) parts.push(`[${wi}:a]asplit=${ws.length}${ws.map((_, k) => `[w${k}]`).join("")}`);
    if (hs.length) parts.push(`[${hi}:a]asplit=${hs.length}${hs.map((_, k) => `[h${k}]`).join("")}`);
    ws.forEach((e, k) => { const ms = Math.round(e.at * 1000); parts.push(`[w${k}]adelay=${ms}|${ms},volume=${e.vol}[ew${k}]`); mix.push(`[ew${k}]`); });
    hs.forEach((e, k) => { const ms = Math.round(e.at * 1000); parts.push(`[h${k}]adelay=${ms}|${ms},volume=${e.vol}[eh${k}]`); mix.push(`[eh${k}]`); });
  }
  parts.push(`${mix.join("")}amix=inputs=${mix.length}:normalize=0:duration=first,atrim=0:${dur},loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[out]`);
  ff(["-y", ...inputs, "-filter_complex", parts.join(";"), "-map", "[out]", "-c:a", "pcm_s16le", out]);
}

/* ── main ── */
const t0 = Date.now();
const browser = await launch();
try {
  if (has("preview")) {
    const dir = path.resolve(flag("out", path.join(path.dirname(tlFile), "preview")));
    fs.mkdirSync(dir, { recursive: true });
    const files = [];
    for (let i = 0; i < tl.scenes.length; i += 1) {
      const s = tl.scenes[i];
      const tin = s.transitionIn?.dur || 0;
      const t = Math.min(tl.duration - 0.05, s.start + tin + 0.7 * Math.max(0.3, s.end - s.start - tin));
      const f = path.join(dir, `scene_${String(i + 1).padStart(2, "0")}.png`);
      fs.writeFileSync(f, await browser.shot(t, "png"));
      files.push(f);
    }
    const cols = Math.min(4, files.length);
    const sheet = path.join(dir, "contact.png");
    ff(["-y", "-framerate", "1", "-i", path.join(dir, "scene_%02d.png"), "-vf", `scale=640:-2,tile=${cols}x${Math.ceil(files.length / cols)}:padding=10:margin=10:color=0x101010`, "-frames:v", "1", sheet]);
    log(`preview: ${files.length} stills → ${dir}`);
    log(`contact sheet: ${sheet}  (open it with read_image and check every scene)`);
  } else {
    const from = Number(flag("from", 0));
    const to = Math.min(tl.duration, Number(flag("to", tl.duration)));
    const total = Math.max(1, Math.round((to - from) * FPS));
    const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const out = path.resolve(flag("out", path.join(path.dirname(tlFile), "renders", `final_${ts}.${tl.output?.container || "mp4"}`)));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const vid = path.join(tmp, "video.mp4");
    const enc = flag("encoder", tl.output?.encoder || "libx264");
    const quality = enc === "libx264" || enc === "libx265" ? ["-preset", "medium", "-crf", String(flag("crf", tl.output?.crf ?? 18))] : ["-b:v", "14M", "-maxrate", "20M", "-bufsize", "28M"];
    const ffp = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-c:v", enc, ...quality, "-pix_fmt", "yuv420p", "-r", String(FPS), "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-movflags", "+faststart", vid], { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((res, rej) => ffp.on("exit", (c) => (c === 0 ? res() : rej(new Error(`ffmpeg video exit ${c}`)))));
    for (let f = 0; f < total; f += 1) {
      const buf = await browser.shot(from + f / FPS);
      if (!ffp.stdin.write(buf)) await new Promise((r) => ffp.stdin.once("drain", r));
      if (f % (FPS * 2) === 0 || f === total - 1) {
        const el = (Date.now() - t0) / 1000;
        log(`frame ${f + 1}/${total} (${(((f + 1) / total) * 100).toFixed(0)}%) · ${el.toFixed(0)}s · eta ${(((el / (f + 1)) * (total - f - 1)) | 0)}s`);
      }
    }
    ffp.stdin.end();
    await done;
    if (has("no-audio")) {
      fs.copyFileSync(vid, out);
    } else {
      const wav = path.join(tmp, "audio.wav");
      buildAudio(to - from, wav);
      ff(["-y", "-i", vid, "-i", wav, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "320k", "-ar", "48000", "-shortest", "-movflags", "+faststart", out]);
    }
    log(`done: ${out} · ${(to - from).toFixed(1)}s video · rendered in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    log(`QA next: node "${path.join(KIT, "study.mjs")}" "${out}"`);
  }
} finally {
  browser.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
}
