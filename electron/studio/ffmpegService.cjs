const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const activeTasks = new Map(); // taskId -> { id, kind, label, status, progress, currentSec, totalSec, error, child, createdAt, updatedAt, result }
let cachedCapabilities = null;

function execFileAsync(bin, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err ? err.code : 0,
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
      });
    });
  });
}

async function testEncoderWorks(encoderName) {
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=128x128:d=0.04:r=25",
    "-frames:v",
    "1",
    "-c:v",
    encoderName,
    "-f",
    "null",
    "-",
  ];
  // VAAPI requires device init
  if (encoderName.endsWith("_vaapi")) {
    const vaapiDevice = fs.existsSync("/dev/dri/renderD128") ? "/dev/dri/renderD128" : null;
    if (!vaapiDevice) return false;
    const vaArgs = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-vaapi_device",
      vaapiDevice,
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=128x128:d=0.04:r=25",
      "-vf",
      "format=nv12,hwupload",
      "-frames:v",
      "1",
      "-c:v",
      encoderName,
      "-f",
      "null",
      "-",
    ];
    const res = await execFileAsync("ffmpeg", vaArgs, 8000);
    return res.ok;
  }
  const res = await execFileAsync("ffmpeg", args, 8000);
  return res.ok;
}

async function detectHardwareCapabilities(forceRefresh = false) {
  if (cachedCapabilities && !forceRefresh) return cachedCapabilities;

  const [ffmpegVer, ffprobeVer, encRes] = await Promise.all([
    execFileAsync("ffmpeg", ["-version"], 5000),
    execFileAsync("ffprobe", ["-version"], 5000),
    execFileAsync("ffmpeg", ["-hide_banner", "-encoders"], 5000),
  ]);

  const ffmpegAvailable = ffmpegVer.ok;
  const ffprobeAvailable = ffprobeVer.ok;
  const encText = encRes.stdout || "";

  const gpuCandidates = [
    { id: "h264_nvenc", label: "NVIDIA NVENC (H.264)", vendor: "nvidia", codec: "h264" },
    { id: "hevc_nvenc", label: "NVIDIA NVENC (HEVC)", vendor: "nvidia", codec: "hevc" },
    { id: "h264_amf", label: "AMD AMF (H.264)", vendor: "amd", codec: "h264" },
    { id: "h264_qsv", label: "Intel QSV (H.264)", vendor: "intel", codec: "h264" },
    { id: "h264_vaapi", label: "VAAPI Hardware (H.264)", vendor: "vaapi", codec: "h264" },
    { id: "h264_videotoolbox", label: "Apple VideoToolbox (H.264)", vendor: "apple", codec: "h264" },
  ];

  const availableGpuEncoders = [];
  if (ffmpegAvailable) {
    for (const cand of gpuCandidates) {
      if (encText.includes(cand.id)) {
        const works = await testEncoderWorks(cand.id);
        if (works) {
          availableGpuEncoders.push(cand);
        }
      }
    }
  }

  const cpuEncoders = [];
  if (encText.includes("libx264")) cpuEncoders.push({ id: "libx264", label: "x264 CPU (H.264)", codec: "h264" });
  if (encText.includes("libx265")) cpuEncoders.push({ id: "libx265", label: "x265 CPU (HEVC)", codec: "hevc" });
  if (encText.includes("libvpx-vp9")) cpuEncoders.push({ id: "libvpx-vp9", label: "VP9 CPU (WebM)", codec: "vp9" });

  cachedCapabilities = {
    ffmpegAvailable,
    ffprobeAvailable,
    gpuAvailable: availableGpuEncoders.length > 0,
    preferredGpuEncoder: availableGpuEncoders[0] || null,
    gpuEncoders: availableGpuEncoders,
    cpuEncoders,
    checkedAt: Date.now(),
  };
  return cachedCapabilities;
}

async function probeMedia(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Media file not found: ${filePath}`);
  }
  const res = await execFileAsync(
    "ffprobe",
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", filePath],
    15000
  );
  if (!res.ok) {
    throw new Error(`ffprobe failed: ${res.stderr || "unknown error"}`);
  }
  const data = JSON.parse(res.stdout || "{}");
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const format = data.format || {};
  const v = streams.find((s) => s.codec_type === "video") || null;
  const a = streams.find((s) => s.codec_type === "audio") || null;

  let fps = 30;
  if (v && v.r_frame_rate) {
    const [n, d] = String(v.r_frame_rate).split("/").map(Number);
    if (n > 0 && d > 0) fps = Math.round((n / d) * 1000) / 1000;
  }

  const width = v ? Number(v.width || 0) : 0;
  const height = v ? Number(v.height || 0) : 0;
  const ext = path.extname(filePath).toLowerCase();
  const vCodec = v ? String(v.codec_name || "").toLowerCase() : "";
  const aCodec = a ? String(a.codec_name || "").toLowerCase() : "";

  const browserVideoOk =
    [".mp4", ".m4v", ".webm", ".mov"].includes(ext) &&
    ["h264", "vp8", "vp9", "av1"].includes(vCodec) &&
    (!a || ["aac", "opus", "vorbis", "mp3"].includes(aCodec));

  return {
    path: filePath,
    duration: Number(format.duration || (v && v.duration) || (a && a.duration) || 0),
    size: Number(format.size || fs.statSync(filePath).size || 0),
    bitrate: Number(format.bit_rate || 0),
    formatName: String(format.format_name || ""),
    width,
    height,
    fps,
    videoCodec: vCodec,
    audioCodec: aCodec,
    sampleRate: a ? Number(a.sample_rate || 48000) : 0,
    channels: a ? Number(a.channels || 2) : 0,
    hasVideo: Boolean(v),
    hasAudio: Boolean(a),
    needsPreviewTranscode: Boolean(v) && !browserVideoOk,
  };
}

function createTaskRecord(kind, label, totalSec = 0) {
  const id = `task_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const task = {
    id,
    kind,
    label,
    status: "running",
    progress: 0,
    currentSec: 0,
    totalSec,
    error: null,
    result: null,
    child: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  activeTasks.set(id, task);
  return task;
}

function serializeTask(t) {
  if (!t) return null;
  return {
    id: t.id,
    kind: t.kind,
    label: t.label,
    status: t.status,
    progress: t.progress,
    currentSec: t.currentSec,
    totalSec: t.totalSec,
    error: t.error,
    result: t.result,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

function listTasks() {
  return Array.from(activeTasks.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 30)
    .map(serializeTask);
}

function cancelTask(taskId) {
  const t = activeTasks.get(taskId);
  if (!t) return { ok: false, error: "Task not found" };
  if (t.status !== "running") return { ok: true, status: t.status };
  t.status = "cancelled";
  t.updatedAt = Date.now();
  try {
    if (t.child && !t.child.killed) {
      t.child.kill("SIGTERM");
      setTimeout(() => {
        try {
          if (t.child && !t.child.killed) t.child.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }, 1200);
    }
  } catch {
    /* ignore */
  }
  return { ok: true, status: "cancelled" };
}

function runFfmpegWithProgress(args, { kind, label, totalSec = 0, onUpdate }) {
  const task = createTaskRecord(kind, label, totalSec);
  const fullArgs = ["-y", "-hide_banner", "-progress", "pipe:1", "-nostats", ...args];

  const promise = new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", fullArgs, { stdio: ["ignore", "pipe", "pipe"] });
    task.child = child;
    let stderrBuf = "";
    let stdoutBuf = "";

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || "";
      for (const line of lines) {
        const [k, v] = line.split("=");
        if (k === "out_time_us" || k === "out_time_ms") {
          const us = Number(v);
          if (Number.isFinite(us) && us >= 0) {
            task.currentSec = us / 1_000_000;
            if (totalSec > 0) {
              task.progress = Math.min(99, Math.max(0, Math.round((task.currentSec / totalSec) * 100)));
            }
            task.updatedAt = Date.now();
            onUpdate?.(serializeTask(task));
          }
        } else if (k === "progress" && v === "end") {
          task.progress = 100;
          task.updatedAt = Date.now();
          onUpdate?.(serializeTask(task));
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      if (stderrBuf.length > 8000) stderrBuf = stderrBuf.slice(-8000);
    });

    child.on("close", (code) => {
      task.child = null;
      if (task.status === "cancelled") {
        task.error = "Cancelled by user";
        onUpdate?.(serializeTask(task));
        reject(new Error("Cancelled by user"));
        return;
      }
      if (code === 0) {
        task.status = "completed";
        task.progress = 100;
        task.updatedAt = Date.now();
        onUpdate?.(serializeTask(task));
        resolve({ task: serializeTask(task) });
      } else {
        task.status = "failed";
        task.error = stderrBuf.trim().slice(-600) || `ffmpeg exited with code ${code}`;
        task.updatedAt = Date.now();
        onUpdate?.(serializeTask(task));
        reject(new Error(task.error));
      }
    });

    child.on("error", (err) => {
      task.child = null;
      task.status = "failed";
      task.error = err?.message || String(err);
      task.updatedAt = Date.now();
      onUpdate?.(serializeTask(task));
      reject(err);
    });
  });

  return { taskId: task.id, promise };
}

async function ensurePreview(filePath, cacheDir, onUpdate) {
  const probe = await probeMedia(filePath);
  if (!probe.needsPreviewTranscode) {
    return { previewPath: filePath, transcoded: false, probe };
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  const stat = fs.statSync(filePath);
  const key = crypto
    .createHash("sha1")
    .update(`${filePath}:${stat.size}:${Math.floor(stat.mtimeMs)}`)
    .digest("hex")
    .slice(0, 14);
  const previewPath = path.join(cacheDir, `preview_${key}.mp4`);
  if (fs.existsSync(previewPath) && fs.statSync(previewPath).size > 0) {
    return { previewPath, transcoded: true, cached: true, probe };
  }

  const args = [
    "-i",
    filePath,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    previewPath,
  ];
  const { promise } = runFfmpegWithProgress(args, {
    kind: "preview",
    label: `Preview: ${path.basename(filePath)}`,
    totalSec: probe.duration,
    onUpdate,
  });
  await promise;
  return { previewPath, transcoded: true, cached: false, probe };
}

async function extractFrame(filePath, timeSec, outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const sec = Math.max(0, Number(timeSec) || 0).toFixed(4);
  const res = await execFileAsync(
    "ffmpeg",
    ["-y", "-hide_banner", "-loglevel", "error", "-ss", sec, "-i", filePath, "-frames:v", "1", "-q:v", "2", outPath],
    15000
  );
  if (!res.ok || !fs.existsSync(outPath)) {
    throw new Error(res.stderr || "Failed to extract frame");
  }
  return outPath;
}

async function extractFilmstrip(filePath, cacheDir, count = 24) {
  const probe = await probeMedia(filePath);
  const dur = Math.max(0.1, probe.duration);
  const stat = fs.statSync(filePath);
  const key = crypto
    .createHash("sha1")
    .update(`${filePath}:${stat.size}:${Math.floor(stat.mtimeMs)}:${count}`)
    .digest("hex")
    .slice(0, 12);
  const stripDir = path.join(cacheDir, `strip_${key}`);
  fs.mkdirSync(stripDir, { recursive: true });

  const existing = fs.readdirSync(stripDir).filter((f) => f.endsWith(".jpg")).sort();
  if (existing.length >= Math.min(count, 4)) {
    return existing.map((f, idx) => ({
      index: idx,
      timeSec: (dur * idx) / Math.max(1, existing.length - 1),
      path: path.join(stripDir, f),
    }));
  }

  const fpsVal = Math.max(0.05, count / dur);
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      filePath,
      "-vf",
      `fps=${fpsVal.toFixed(4)},scale=240:-1`,
      "-frames:v",
      String(count),
      "-q:v",
      "5",
      path.join(stripDir, "frame_%04d.jpg"),
    ],
    45000
  );

  const files = fs.readdirSync(stripDir).filter((f) => f.endsWith(".jpg")).sort();
  return files.map((f, idx) => ({
    index: idx,
    timeSec: files.length > 1 ? (dur * idx) / (files.length - 1) : 0,
    path: path.join(stripDir, f),
  }));
}

async function extractAudioWaveform(filePath, samplesCount = 240) {
  const res = await new Promise((resolve) => {
    const child = spawn("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      filePath,
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "s16le",
      "pipe:1",
    ]);
    const chunks = [];
    child.stdout.on("data", (c) => chunks.push(c));
    child.on("close", (code) => {
      resolve({ ok: code === 0, buf: Buffer.concat(chunks) });
    });
    child.on("error", () => resolve({ ok: false, buf: Buffer.alloc(0) }));
  });

  if (!res.ok || res.buf.length < 4) {
    return { peaks: [], duration: 0 };
  }
  const sampleCountTotal = Math.floor(res.buf.length / 2);
  const bucketSize = Math.max(1, Math.floor(sampleCountTotal / samplesCount));
  const peaks = [];
  for (let i = 0; i < samplesCount; i++) {
    const start = i * bucketSize;
    const end = Math.min(sampleCountTotal, start + bucketSize);
    let maxAmp = 0;
    for (let j = start; j < end; j++) {
      const val = Math.abs(res.buf.readInt16LE(j * 2)) / 32768;
      if (val > maxAmp) maxAmp = val;
    }
    peaks.push(Math.round(maxAmp * 1000) / 1000);
  }
  return { peaks, duration: sampleCountTotal / 8000 };
}

async function processAudioFile({ inputPath, outputPath, operation, params = {} }) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const filters = [];
  if (operation === "normalize") {
    filters.push("loudnorm=I=-14:TP=-1.0:LRA=11");
  } else if (operation === "denoise") {
    filters.push("afftdn=nf=-25");
  } else if (operation === "compress") {
    filters.push("acompressor=threshold=-18dB:ratio=3:attack=15:release=200");
  } else if (operation === "eq_voice") {
    filters.push("highpass=f=85,equalizer=f=2800:width_type=o:width=1.2:g=2.5");
  } else if (operation === "speed") {
    const tempo = Math.min(2.0, Math.max(0.5, Number(params.speed || 1)));
    filters.push(`atempo=${tempo}`);
  } else if (operation === "pitch") {
    const semitones = Math.max(-12, Math.min(12, Number(params.semitones || 0)));
    const factor = Math.pow(2, semitones / 12);
    filters.push(`asetrate=48000*${factor.toFixed(5)},aresample=48000,atempo=${(1 / factor).toFixed(5)}`);
  } else if (operation === "fade") {
    const fadeIn = Math.max(0, Number(params.fadeIn || 0));
    const fadeOut = Math.max(0, Number(params.fadeOut || 0));
    const dur = Math.max(0.2, Number(params.duration || 5));
    if (fadeIn > 0) filters.push(`afade=t=in:st=0:d=${fadeIn}`);
    if (fadeOut > 0) filters.push(`afade=t=out:st=${Math.max(0, dur - fadeOut).toFixed(3)}:d=${fadeOut}`);
  } else if (operation === "volume") {
    const vol = Math.max(0, Math.min(3, Number(params.volume ?? 1)));
    filters.push(`volume=${vol}`);
  }

  const args = ["-i", inputPath];
  if (filters.length > 0) {
    args.push("-af", filters.join(","));
  }
  args.push("-c:a", "pcm_s16le", "-ar", "48000", outputPath);
  const res = await execFileAsync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], 60000);
  if (!res.ok) throw new Error(res.stderr || "Audio processing failed");
  return { outputPath };
}

async function renderProjectVideo({ inputVideoPath, outputPath, videoSettings, audioMixClips = [], onUpdate }) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const probe = await probeMedia(inputVideoPath);
  const caps = await detectHardwareCapabilities();

  const width = Number(videoSettings.width || probe.width || 1920);
  const height = Number(videoSettings.height || probe.height || 1080);
  const fps = Number(videoSettings.fps || 30);
  const useGpu = videoSettings.renderer === "gpu" && caps.gpuAvailable && caps.preferredGpuEncoder;

  const args = ["-i", inputVideoPath];
  const activeAudio = audioMixClips.filter((c) => c && c.path && fs.existsSync(c.path) && !c.muted);
  for (const clip of activeAudio) {
    args.push("-i", clip.path);
  }

  const vfParts = [`scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,fps=${fps}`];
  const filterComplex = [];
  filterComplex.push(`[0:v]${vfParts.join(",")}[vout]`);

  let audioMap = "0:a?";
  if (activeAudio.length > 0) {
    const mixInputs = [];
    activeAudio.forEach((clip, idx) => {
      const inIdx = idx + 1;
      const delayMs = Math.max(0, Math.round((Number(clip.startSec) || 0) * 1000));
      const vol = Math.max(0, Math.min(3, Number(clip.volume ?? 1)));
      const fChain = [];
      if (clip.trimStart > 0 || clip.duration > 0) {
        const start = Math.max(0, Number(clip.trimStart || 0));
        const end = clip.duration > 0 ? start + Number(clip.duration) : undefined;
        fChain.push(end ? `atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS` : `atrim=start=${start},asetpts=PTS-STARTPTS`);
      }
      if (clip.fadeIn > 0) fChain.push(`afade=t=in:st=0:d=${clip.fadeIn}`);
      if (clip.fadeOut > 0 && clip.duration > 0) {
        fChain.push(`afade=t=out:st=${Math.max(0, clip.duration - clip.fadeOut).toFixed(3)}:d=${clip.fadeOut}`);
      }
      fChain.push(`volume=${vol}`);
      if (delayMs > 0) fChain.push(`adelay=${delayMs}|${delayMs}`);
      const label = `a${idx}`;
      filterComplex.push(`[${inIdx}:a]${fChain.join(",")}[${label}]`);
      mixInputs.push(`[${label}]`);
    });
    if (mixInputs.length === 1) {
      audioMap = mixInputs[0];
    } else {
      filterComplex.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=longest:normalize=0[aout]`);
      audioMap = "[aout]";
    }
  }

  args.push("-filter_complex", filterComplex.join(";"), "-map", "[vout]", "-map", audioMap);

  if (useGpu) {
    const enc = caps.preferredGpuEncoder.id;
    if (enc.endsWith("_vaapi")) {
      args.unshift("-vaapi_device", "/dev/dri/renderD128");
    }
    args.push("-c:v", enc);
    if (enc.includes("nvenc")) {
      args.push("-preset", "p5", "-cq", String(videoSettings.qualityCrf ?? 18));
    }
  } else {
    const cpuCodec = videoSettings.codec === "hevc" ? "libx265" : "libx264";
    args.push("-c:v", cpuCodec, "-preset", "medium", "-crf", String(videoSettings.qualityCrf ?? 18));
  }

  args.push(
    "-pix_fmt",
    "yuv420p",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-c:a",
    "aac",
    "-b:a",
    String(videoSettings.audioBitrate || "320k"),
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    outputPath
  );

  const { taskId, promise } = runFfmpegWithProgress(args, {
    kind: "render",
    label: `Render: ${path.basename(outputPath)}`,
    totalSec: probe.duration,
    onUpdate,
  });
  await promise;
  return { taskId, outputPath, encoderUsed: useGpu ? caps.preferredGpuEncoder.id : "cpu" };
}

async function qaAuditVideo(filePath) {
  const probe = await probeMedia(filePath);
  const [volRes, blackRes] = await Promise.all([
    probe.hasAudio
      ? execFileAsync("ffmpeg", ["-hide_banner", "-i", filePath, "-af", "volumedetect", "-f", "null", "-"], 30000)
      : Promise.resolve({ ok: true, stderr: "" }),
    execFileAsync("ffmpeg", ["-hide_banner", "-i", filePath, "-vf", "blackdetect=d=0.1:pix_th=0.10", "-f", "null", "-"], 30000),
  ]);

  let maxVolumeDb = null;
  let meanVolumeDb = null;
  const maxMatch = /max_volume:\s*([-\d.]+)\s*dB/i.exec(volRes.stderr);
  const meanMatch = /mean_volume:\s*([-\d.]+)\s*dB/i.exec(volRes.stderr);
  if (maxMatch) maxVolumeDb = Number(maxMatch[1]);
  if (meanMatch) meanVolumeDb = Number(meanMatch[1]);

  const blackSegments = [];
  const blackRegex = /black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g;
  let m;
  while ((m = blackRegex.exec(blackRes.stderr)) !== null) {
    blackSegments.push({
      start: Number(m[1]),
      end: Number(m[2]),
      duration: Number(m[3]),
    });
  }

  const audioClipping = maxVolumeDb !== null && maxVolumeDb >= -0.2;
  return {
    probe,
    maxVolumeDb,
    meanVolumeDb,
    audioClipping,
    blackSegments,
    passed: probe.hasVideo && probe.duration > 0 && !audioClipping && blackSegments.length === 0,
    checkedAt: Date.now(),
  };
}

async function stripAudioFromVideo(inputPath, outputPath) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const res = await execFileAsync(
    "ffmpeg",
    ["-y", "-hide_banner", "-loglevel", "error", "-i", inputPath, "-c:v", "copy", "-an", "-movflags", "+faststart", outputPath],
    30000
  );
  if (!res.ok || !fs.existsSync(outputPath)) {
    throw new Error(res.stderr || "Failed to strip audio");
  }
  return { outputPath };
}

module.exports = {
  detectHardwareCapabilities,
  probeMedia,
  ensurePreview,
  extractFrame,
  extractFilmstrip,
  extractAudioWaveform,
  processAudioFile,
  renderProjectVideo,
  qaAuditVideo,
  stripAudioFromVideo,
  listTasks,
  cancelTask,
};
