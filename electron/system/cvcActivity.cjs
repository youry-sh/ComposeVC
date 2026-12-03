/**
 * Активность CVC для профиля: сколько ревизий сохранено в каждый день.
 * Источник: userData/cvc/registry.json (projects) → manifests/<yyyy-mm>/*.json.
 * Инкрементально по mtime (JSON читается только у новых файлов), чанками через
 * setImmediate; по таймауту отдаётся кэш со stale: true. Наружу — без путей.
 */
"use strict";
const fsp = require("fs").promises;
const path = require("path");
const PROJECT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH_RE = /^\d{4}-\d{2}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = new Set(["auto", "manual", "rollback"]);
const CHUNK = 8;
const MAX_FILES = 20000;
const CHECKPOINTS = 80;
const toInt = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);
const yieldNow = () => new Promise((resolve) => setImmediate(resolve));
function localDateKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function createCvcActivity({ userDataPath, log = console } = {}) {
  const root = path.join(String(userDataPath || ""), "cvc");
  const meta = new Map(); // "projectId/month/file" → { mtimeMs, size, dayKey, type, revisionId, at, projectName }
  let last = empty(new Date().toISOString());
  const warn = (message) => {
    if (!log || typeof log.warn !== "function") return;
    try { log.warn(`[cvcActivity] ${message}`); } catch { /* лог не должен ломать работу */ }
  };
  function empty(scanAt) {
    return { days: {}, revisionCount: 0, lastScanAt: scanAt, lastScanMtime: 0, stale: false, checkpoints: [] };
  }
  /** Кэш (или предыдущий сохранённый результат), если скан не успел за таймаут. */
  function stale(previous) {
    if (last.revisionCount > 0 || Object.keys(last.days).length > 0) return { ...last, stale: true };
    const prev = previous && typeof previous === "object" ? previous : null;
    const days = {};
    if (prev) for (const [key, value] of Object.entries(prev.days && typeof prev.days === "object" ? prev.days : {})) if (DAY_RE.test(key)) days[key] = toInt(value);
    return {
      days,
      revisionCount: prev ? toInt(prev.revisionCount) : 0,
      lastScanAt: prev && typeof prev.lastScanAt === "string" ? prev.lastScanAt : null,
      lastScanMtime: prev ? toInt(prev.lastScanMtime) : 0,
      stale: true,
      checkpoints: last.checkpoints,
    };
  }
  /** Реестр проектов: только валидные идентификаторы и display-name (не путь). */
  async function readRegistry() {
    let raw = null;
    try {
      raw = await fsp.readFile(path.join(root, "registry.json"), "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") return {}; // истории ещё нет — это не ошибка
      throw error;
    }
    const reg = JSON.parse(raw);
    const projects = reg && typeof reg === "object" && reg.projects && typeof reg.projects === "object" ? reg.projects : {};
    const out = {};
    for (const [id, entry] of Object.entries(projects)) if (PROJECT_RE.test(id)) out[id] = entry && typeof entry === "object" ? entry : {};
    return out;
  }
  async function collectFiles(projects) {
    const files = [];
    for (const [projectId, project] of Object.entries(projects)) {
      const name = project.displayName;
      const projectName = typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : "Проект";
      const manifestsDir = path.join(root, projectId, "manifests");
      let months = [];
      try { months = await fsp.readdir(manifestsDir, { withFileTypes: true }); } catch { continue; }
      for (const month of months) {
        if (!month.isDirectory() || !MONTH_RE.test(month.name)) continue;
        const dir = path.join(manifestsDir, month.name);
        let entries = [];
        try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
          if (!entry.isFile() || entry.name.startsWith(".") || !entry.name.endsWith(".json")) continue;
          files.push({ abs: path.join(dir, entry.name), key: `${projectId}/${month.name}/${entry.name}`, projectName });
          if (files.length >= MAX_FILES) return files;
        }
      }
    }
    return files;
  }
  /** Один манифест: в кэш попадает только то, что нужно профилю (без путей). */
  async function readOne(file) {
    let manifest = null;
    try { manifest = JSON.parse(await fsp.readFile(file.abs, "utf8")); } catch { manifest = null; }
    const at = manifest && typeof manifest.createdAt === "string" && Number.isFinite(Date.parse(manifest.createdAt)) ? manifest.createdAt : null;
    const revisionId = manifest && typeof manifest.revisionId === "string" && manifest.revisionId ? manifest.revisionId : null;
    const type = manifest && TYPES.has(manifest.type) ? manifest.type : null;
    const dayKey = at ? localDateKey(at) : null;
    if (!at || !revisionId || !dayKey) {
      meta.set(file.key, { mtimeMs: file.mtimeMs, size: file.size, dayKey: null });
      return;
    }
    meta.set(file.key, { mtimeMs: file.mtimeMs, size: file.size, dayKey, type: type || "auto", revisionId, at, projectName: file.projectName });
  }
  async function runScan({ timeoutMs, previous }) {
    const started = Date.now();
    const budget = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : 1500;
    const expired = () => Date.now() - started > budget;
    const files = await collectFiles(await readRegistry());
    const pending = [];
    let maxMtime = 0;
    for (const file of files) {
      if (expired()) return stale(previous);
      const stat = await fsp.stat(file.abs).catch(() => null);
      if (!stat) continue;
      if (stat.mtimeMs > maxMtime) maxMtime = stat.mtimeMs;
      const known = meta.get(file.key);
      if (known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) continue;
      pending.push({ ...file, mtimeMs: stat.mtimeMs, size: stat.size });
    }
    for (let index = 0; index < pending.length; index += CHUNK) {
      await yieldNow();
      if (expired()) return stale(previous);
      await Promise.all(pending.slice(index, index + CHUNK).map(readOne));
    }
    if (expired()) return stale(previous);
    const alive = new Set(files.map((file) => file.key));
    for (const key of [...meta.keys()]) if (!alive.has(key)) meta.delete(key);
    const days = {};
    const checkpoints = [];
    for (const entry of meta.values()) {
      if (!entry.dayKey) continue;
      days[entry.dayKey] = (days[entry.dayKey] || 0) + 1;
      checkpoints.push({ revisionId: entry.revisionId, at: entry.at, projectName: entry.projectName, type: entry.type });
    }
    checkpoints.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.revisionId.localeCompare(a.revisionId));
    last = {
      days,
      revisionCount: checkpoints.length,
      lastScanAt: new Date().toISOString(),
      lastScanMtime: maxMtime,
      stale: false,
      checkpoints: checkpoints.slice(0, CHECKPOINTS),
    };
    return last;
  }
  async function scan(options = {}) {
    const opts = options && typeof options === "object" ? options : {};
    try {
      return await runScan({ timeoutMs: opts.timeoutMs, previous: opts.previous });
    } catch (error) {
      warn(`скан не удался: ${(error && error.message) || error}`);
      return stale(opts.previous);
    }
  }
  return { scan, getCheckpoints: () => last.checkpoints.slice(), getCached: () => ({ ...last }) };
}
module.exports = { createCvcActivity };
