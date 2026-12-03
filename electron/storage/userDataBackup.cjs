"use strict";

/**
 * UserData backup / transfer.
 *
 * The whole application memory lives under one folder (Electron `userData`):
 * provider config, chats and sessions, skills, prompts, project
 * history (cvc), agents, runner jobs, web
 * engine bindings, localStorage leveldb… Export walks that folder and writes a
 * single ZIP with a small manifest, so the same archive can be imported on
 * another machine. Import never deletes anything: it overwrites the matching
 * paths, keeps everything else, and first writes a safety ZIP of the current
 * state into `<userData>/backups/`.
 *
 * Only pure caches (Chromium `Cache`, `GPUCache`, …) and our own `backups`
 * folder are skipped — they are rebuilt on start and would only bloat the file.
 */

const fs = require("fs");
const fsp = fs.promises;
const os = require("os");
const path = require("path");
const JSZip = require("jszip");

const MANIFEST_NAME = "composevc-userdata.json";
const BACKUP_DIR = "backups";
/** Import is unpacked here and applied on the next start (see applyPendingUserDataImport). */
const PENDING_DIR = ".pending-import";
const PENDING_MARKER = "import-pending.json";
const MAX_BACKUPS = 5;
/** Above this we stop instead of filling RAM with one huge buffer. */
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

/** Rebuilt on every start — never user data. */
const SKIP_DIRS = new Set([
  "Cache",
  "Code Cache",
  "GPUCache",
  "GPUCache_",
  "DawnCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GraphiteDawnCache",
  "ShaderCache",
  "GrShaderCache",
  "Crashpad",
  "crashpad",
  "backups",
  "logs",
  "temp",
  "tmp",
]);

const SKIP_FILES = new Set(["crash.log", "proxy.log", ".DS_Store", "Thumbs.db"]);

function stamp(date = new Date()) {
  const pad = (value, width = 2) => String(value).padStart(width, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

/** Write via `<file>.tmp` + rename so a crash never leaves half a ZIP. */
async function writeFileAtomic(filePath, data) {
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, data);
  try {
    await fsp.rename(tmp, filePath);
  } catch {
    /* Windows keeps the target pinned — drop it and retry once. */
    await fsp.rm(filePath, { force: true });
    await fsp.rename(tmp, filePath);
  }
}

/** Every regular file under `root` with a forward-slash relative name. */
async function collectFiles(root) {
  const files = [];
  let total = 0;
  const stack = [""];
  while (stack.length) {
    const rel = stack.pop();
    const abs = rel ? path.join(root, rel) : root;
    let entries;
    try {
      entries = await fsp.readdir(abs, { withFileTypes: true });
    } catch {
      continue; // unreadable folder — skip, never fail the whole backup
    }
    for (const entry of entries) {
      const name = entry.name;
      if (entry.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${name}` : name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name)) continue;
        stack.push(childRel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (SKIP_FILES.has(name) || name.endsWith(".tmp") || name.endsWith(".part")) continue;
      const absChild = path.join(root, childRel);
      let stat;
      try {
        stat = await fsp.stat(absChild);
      } catch {
        continue;
      }
      total += stat.size;
      if (total > MAX_TOTAL_BYTES) {
        throw new Error("userData больше 2 ГБ — очистите старые данные или папку backups");
      }
      files.push({ rel: childRel, abs: absChild, size: stat.size, mtime: stat.mtime });
    }
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files, total };
}

async function pruneBackups(root) {
  const dir = path.join(root, BACKUP_DIR);
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return;
  }
  const ours = names
    .filter((name) => /^(userdata|pre-import)-\d{8}-\d{6}\.zip$/.test(name))
    .sort()
    .reverse();
  for (const stale of ours.slice(MAX_BACKUPS)) {
    await fsp.rm(path.join(dir, stale), { force: true }).catch(() => {});
  }
}

async function buildArchive(root, manifest) {
  const { files, total } = await collectFiles(root);
  const zip = new JSZip();
  if (manifest) {
    zip.file(
      MANIFEST_NAME,
      JSON.stringify({ ...manifest, files: files.length, bytes: total }, null, 2)
    );
  }
  let packed = 0;
  for (const file of files) {
    let data;
    try {
      data = await fsp.readFile(file.abs);
    } catch {
      continue; // locked mid-write — that single file is skipped
    }
    zip.file(file.rel, data, { binary: true, date: file.mtime });
    packed += 1;
  }
  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
    platform: "UNIX",
  });
  return { buffer, files: packed, bytes: total };
}

/**
 * Pack the whole userData folder into `outPath` and keep one rotating copy in
 * `<userData>/backups` unless the caller opts out.
 */
async function exportUserData(userDataPath, options = {}) {
  const root = path.resolve(String(userDataPath || ""));
  if (!userDataPath) throw new Error("Не найден путь userData");
  if (!options.outPath) throw new Error("Не указан путь для архива");
  const outPath = path.resolve(String(options.outPath));
  if (path.relative(root, outPath) === "") throw new Error("Нельзя перезаписать папку userData");

  const { buffer, files, bytes } = await buildArchive(root, {
    kind: "composevc-userdata",
    formatVersion: 1,
    createdAt: new Date().toISOString(),
    appVersion: String(options.appVersion || ""),
    platform: `${process.platform}-${process.arch}`,
    host: os.hostname(),
  });
  await writeFileAtomic(outPath, buffer);

  let backupPath = null;
  if (options.keepSafetyCopy !== false) {
    backupPath = path.join(root, BACKUP_DIR, `userdata-${stamp()}.zip`);
    try {
      await writeFileAtomic(backupPath, buffer);
      await pruneBackups(root);
    } catch {
      backupPath = null; // a read-only userData must not fail the export
    }
  }

  return {
    path: outPath,
    backupPath,
    files,
    bytes,
    zipBytes: buffer.length,
    createdAt: new Date().toISOString(),
  };
}

/** Archive name → safe relative path inside userData (blocks zip-slip). */
function safeRelativePath(name) {
  const raw = String(name || "").replace(/\\/g, "/").trim();
  if (!raw) return "";
  if (/^[A-Za-z]:/.test(raw)) return "";
  const parts = raw
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .split("/")
    .filter((part) => part && part !== ".");
  if (!parts.length || parts.some((part) => part === "..")) return "";
  return parts.join("/");
}

function isInside(root, target) {
  const rel = path.relative(root, target);
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Restore an archive over the current userData. Matching files are overwritten,
 * everything else stays; the previous state is archived first.
 */
async function importUserData(userDataPath, options = {}) {
  if (!userDataPath) throw new Error("Не найден путь userData");
  if (!options.zipPath) throw new Error("Не выбран архив");
  const root = path.resolve(String(userDataPath));
  const zipPath = path.resolve(String(options.zipPath));

  const info = await fsp.stat(zipPath).catch(() => null);
  if (!info || !info.isFile()) throw new Error("Файл архива не найден");

  const buffer = await fsp.readFile(zipPath);
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error("Не удалось прочитать ZIP — файл повреждён или это не архив");
  }

  const entries = [];
  for (const entry of Object.values(zip.files)) {
    if (!entry || entry.dir) continue;
    const rel = safeRelativePath(entry.name);
    if (!rel || rel === MANIFEST_NAME) continue;
    entries.push({ rel, entry });
  }
  if (!entries.length) throw new Error("В архиве нет файлов userData");

  let manifest = null;
  const manifestFile = zip.file(MANIFEST_NAME);
  if (manifestFile) {
    try {
      manifest = JSON.parse(await manifestFile.async("string"));
    } catch {
      manifest = null;
    }
  }

  /* Safety copy of what is on disk right now — before anything is replaced. */
  let backupPath = null;
  if (options.keepSafetyCopy !== false) {
    const target = path.join(root, BACKUP_DIR, `pre-import-${stamp()}.zip`);
    try {
      const { buffer: safety } = await buildArchive(root, {
        kind: "composevc-userdata",
        formatVersion: 1,
        createdAt: new Date().toISOString(),
        reason: "pre-import",
      });
      await writeFileAtomic(target, safety);
      backupPath = target;
    } catch {
      backupPath = null;
    }
  }

  /* The archive is unpacked into a staging folder and applied on the next start:
     the running app keeps every store in memory (and Chromium holds leveldb
     open), so a live overwrite would be silently reverted by its next save. */
  const staging = path.join(root, PENDING_DIR);
  await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
  await ensureDir(staging);

  let staged = 0;
  let skipped = 0;
  let bytes = 0;
  for (const { rel, entry } of entries) {
    const target = path.join(staging, ...rel.split("/"));
    if (!isInside(staging, target)) {
      skipped += 1;
      continue;
    }
    let data;
    try {
      data = await entry.async("nodebuffer");
    } catch {
      skipped += 1;
      continue;
    }
    try {
      await ensureDir(path.dirname(target));
      await fsp.writeFile(target, data);
      staged += 1;
      bytes += data.length;
    } catch {
      skipped += 1;
    }
  }
  if (!staged) {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    throw new Error("Не удалось распаковать архив — нет доступных для записи файлов");
  }

  await writeFileAtomic(
    path.join(staging, PENDING_MARKER),
    JSON.stringify(
      {
        kind: "composevc-userdata-import",
        stagedAt: new Date().toISOString(),
        source: zipPath,
        files: staged,
        bytes,
        manifest,
      },
      null,
      2
    )
  );
  await pruneBackups(root);

  return {
    staged,
    written: staged,
    skipped,
    bytes,
    backupPath,
    manifest,
    restartRequired: true,
  };
}

/** Plain recursive file list (no cache skipping) for the staging folder. */
async function walkAll(root) {
  const out = [];
  const stack = [""];
  while (stack.length) {
    const rel = stack.pop();
    const abs = rel ? path.join(root, rel) : root;
    let entries;
    try {
      entries = await fsp.readdir(abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        stack.push(childRel);
        continue;
      }
      if (entry.isFile()) out.push({ rel: childRel, abs: path.join(root, childRel) });
    }
  }
  return out;
}

/**
 * Applies a staged import to userData. Called once at start-up, before any
 * store opens a file, so the restored data is what the app actually loads.
 * Safe to run twice: the marker is removed only after a complete copy.
 */
async function applyPendingUserDataImport(userDataPath) {
  if (!userDataPath) return { applied: false };
  const root = path.resolve(String(userDataPath));
  const staging = path.join(root, PENDING_DIR);
  const marker = path.join(staging, PENDING_MARKER);

  let info = null;
  try {
    info = JSON.parse(await fsp.readFile(marker, "utf8"));
  } catch {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    return { applied: false };
  }

  const files = await walkAll(staging);
  let written = 0;
  let skipped = 0;
  for (const file of files) {
    if (file.rel === PENDING_MARKER) continue;
    const target = path.join(root, ...file.rel.split("/"));
    if (!isInside(root, target)) {
      skipped += 1;
      continue;
    }
    try {
      await ensureDir(path.dirname(target));
      await fsp.copyFile(file.abs, target);
      written += 1;
    } catch {
      skipped += 1;
    }
  }

  if (written) {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    return { applied: true, written, skipped, info };
  }
  return { applied: false, written, skipped, info };
}

module.exports = {
  MANIFEST_NAME,
  BACKUP_DIR,
  PENDING_DIR,
  PENDING_MARKER,
  MAX_BACKUPS,
  exportUserData,
  importUserData,
  applyPendingUserDataImport,
  collectFiles,
  safeRelativePath,
};

