/**
 * activity.json — активность профиля по дням: заходы, вызовы инструментов,
 * чекпоинты. Один писатель (очередь), tmp + fsync + rename, предыдущая версия
 * → .bak, битый JSON только читается. days ≤ 400, months/totals не уменьшаются.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const SCHEMA_VERSION = 1;
const MAX_DAYS = 400;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const FIELDS = ["opens", "toolCalls", "cvc"];
const toInt = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);
const emptyBucket = () => ({ opens: 0, toolCalls: 0, cvc: 0 });
/** Локальная дата — ровно тот же формат ключа, что пишет usageStore. */
function localDateKey(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function shiftDay(key, delta) {
  const [y, m, d] = String(key).split("-").map(Number);
  return localDateKey(new Date(y, m - 1, d + Number(delta || 0)));
}
/** ISO-строка → мс; null, если метка отсутствует или не парсится. */
function stampMs(value) {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
const bucketOf = (value) => Object.fromEntries(FIELDS.map((field) => [field, value && typeof value === "object" ? toInt(value[field]) : 0]));
const emptyState = () => ({
  schemaVersion: SCHEMA_VERSION, days: {}, months: {}, totals: { opens: 0, firstDay: null },
  cvc: { lastScanMtime: 0, revisionCount: 0, lastScanAt: null, days: {} },
});
function normalize(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== "object") return state;
  const days = raw.days && typeof raw.days === "object" ? raw.days : {};
  const months = raw.months && typeof raw.months === "object" ? raw.months : {};
  const totals = raw.totals && typeof raw.totals === "object" ? raw.totals : {};
  const cvc = raw.cvc && typeof raw.cvc === "object" ? raw.cvc : {};
  const cvcDays = cvc.days && typeof cvc.days === "object" ? cvc.days : {};
  for (const [key, value] of Object.entries(days)) if (DAY_RE.test(key)) state.days[key] = bucketOf(value);
  for (const [key, value] of Object.entries(months)) if (MONTH_RE.test(key)) state.months[key] = bucketOf(value);
  for (const [key, value] of Object.entries(cvcDays)) if (DAY_RE.test(key)) state.cvc.days[key] = toInt(value);
  const firstDay = typeof totals.firstDay === "string" && DAY_RE.test(totals.firstDay) ? totals.firstDay : null;
  Object.assign(state.totals, { opens: toInt(totals.opens), firstDay });
  Object.assign(state.cvc, { revisionCount: toInt(cvc.revisionCount), lastScanMtime: toInt(cvc.lastScanMtime), lastScanAt: typeof cvc.lastScanAt === "string" ? cvc.lastScanAt : null });
  return state;
}
const mergeBucket = (prev, acc) => Object.fromEntries(FIELDS.map((field) => [field, Math.max(prev ? toInt(prev[field]) : 0, toInt(acc[field]))]));
/** Обрезка дней до 400 + пересчёт месяцев/итогов без уменьшения сохранённых значений. */
function refresh(state) {
  const keys = Object.keys(state.days).sort();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete state.days[key];
  // cvc.days хранится отдельно от days — без своей обрезки словарь растёт бесконечно.
  const cvcKeys = Object.keys(state.cvc.days).sort();
  for (const key of cvcKeys.slice(0, Math.max(0, cvcKeys.length - MAX_DAYS))) delete state.cvc.days[key];
  let sum = 0, first = null;
  for (const [key, bucket] of Object.entries(state.days)) {
    sum += bucket.opens;
    if (!first || key < first) first = key;
  }
  for (const key of Object.keys(state.cvc.days)) if (!first || key < first) first = key;
  if (sum > state.totals.opens) state.totals.opens = sum;
  if (first && (!state.totals.firstDay || first < state.totals.firstDay)) state.totals.firstDay = first;
  const sums = {};
  const note = (key, bucket) => {
    const month = key.slice(0, 7);
    if (!MONTH_RE.test(month)) return;
    const acc = sums[month] || emptyBucket();
    for (const field of FIELDS) acc[field] += toInt(bucket[field]);
    sums[month] = acc;
  };
  for (const [key, bucket] of Object.entries(state.days)) note(key, bucket);
  for (const [key, count] of Object.entries(state.cvc.days)) if (!state.days[key]) note(key, { cvc: count });
  for (const [month, acc] of Object.entries(sums)) state.months[month] = mergeBucket(state.months[month], acc);
}
/** usage.daily — массив строк usageStore либо объект по датам; берётся max, не сумма. */
function toolCallPairs(usageDaily) {
  const pairs = [];
  const push = (key, row) => {
    if (typeof key === "string" && DAY_RE.test(key)) pairs.push([key, toInt(row && typeof row === "object" ? (row.toolCalls ?? row.calls) : row)]);
  };
  if (Array.isArray(usageDaily)) {
    for (const row of usageDaily) if (row && typeof row === "object") push(String(row.date || row.key || row.day || ""), row);
  } else if (usageDaily && typeof usageDaily === "object") {
    for (const [key, row] of Object.entries(usageDaily)) push(key, row);
  }
  return pairs;
}
function createActivityStore({ userDataPath, log = console } = {}) {
  const file = path.join(String(userDataPath || ""), "activity.json");
  let state = emptyState();
  let readOnly = false;
  let chain = Promise.resolve();
  let writeSeq = 0;
  const warn = (message) => {
    if (!log || typeof log.warn !== "function") return;
    try { log.warn(`[activity] ${message}`); } catch { /* лог не должен ломать работу */ }
  };
  const readJson = (target) => {
    try { return { ok: true, value: JSON.parse(fs.readFileSync(target, "utf8")) }; } catch (error) { return { ok: false, missing: Boolean(error && error.code === "ENOENT") }; }
  };
  /** Основной файл → .bak → пусто; битый основной файл НЕ перезаписывается. */
  const load = () => {
    const main = readJson(file);
    state = normalize(main.ok ? main.value : readJson(`${file}.bak`).value || null);
    readOnly = !main.ok && !main.missing;
    if (readOnly) warn("activity.json повреждён — изменения не сохраняются");
    refresh(state);
  };
  /** Слияние с уже записанным на диск состоянием: параллельный экземпляр стора мог успеть записать свои дни. */
  const absorb = (disk) => {
    for (const [key, bucket] of Object.entries(disk.days)) state.days[key] = mergeBucket(state.days[key], bucket);
    for (const [key, count] of Object.entries(disk.cvc.days)) state.cvc.days[key] = Math.max(toInt(state.cvc.days[key]), toInt(count));
    for (const [month, bucket] of Object.entries(disk.months)) state.months[month] = mergeBucket(state.months[month], bucket);
    state.totals.opens = Math.max(toInt(state.totals.opens), toInt(disk.totals.opens));
    const firstDay = disk.totals.firstDay;
    if (firstDay && (!state.totals.firstDay || firstDay < state.totals.firstDay)) state.totals.firstDay = firstDay;
    state.cvc.revisionCount = Math.max(toInt(state.cvc.revisionCount), toInt(disk.cvc.revisionCount));
    state.cvc.lastScanMtime = Math.max(toInt(state.cvc.lastScanMtime), toInt(disk.cvc.lastScanMtime));
    const diskAt = stampMs(disk.cvc.lastScanAt);
    const ownAt = stampMs(state.cvc.lastScanAt);
    if (diskAt !== null && (ownAt === null || diskAt > ownAt)) state.cvc.lastScanAt = disk.cvc.lastScanAt;
  };
  const write = () => {
    if (readOnly) return { ok: false, error: "Файл повреждён, изменения не сохраняются" };
    // Уникальный tmp: два экземпляра стора не должны перетирать один и тот же .tmp.
    const tmp = `${file}.${process.pid}.${(writeSeq += 1)}.tmp`;
    let fd = null;
    try {
      const disk = readJson(file);
      if (!disk.ok && !disk.missing) {
        readOnly = true;
        warn("activity.json повреждён — изменения не сохраняются");
        return { ok: false, error: "Файл повреждён, изменения не сохраняются" };
      }
      if (disk.ok) {
        absorb(normalize(disk.value));
        refresh(state);
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
      fd = fs.openSync(tmp, "w");
      fs.writeSync(fd, JSON.stringify(state, null, 2), null, "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fs.renameSync(tmp, file);
      return { ok: true };
    } catch (error) {
      try { if (fd !== null) fs.closeSync(fd); } catch { /* уже закрыт */ }
      try { fs.unlinkSync(tmp); } catch { /* файла может уже не быть */ }
      warn(`не удалось записать activity.json: ${(error && error.message) || error}`);
      return { ok: false, error: "Не удалось сохранить статистику" };
    }
  };
  const run = (fn) => { const job = chain.then(fn, fn); chain = job.then(() => undefined, () => undefined); return job; };
  const touch = () => { refresh(state); return write(); };
  const result = (extra, res) => (res.ok ? { ok: true, ...extra } : { ok: false, error: res.error });
  function recordOpen() {
    return run(() => {
      const key = localDateKey();
      const day = state.days[key] || emptyBucket();
      day.opens += 1;
      state.days[key] = day;
      state.totals.opens += 1;
      return result({ day: key, opens: day.opens }, touch());
    });
  }
  function backfillToolCalls(usageDaily) {
    return run(() => {
      let updated = 0;
      for (const [key, value] of toolCallPairs(usageDaily)) {
        const day = state.days[key] || emptyBucket();
        if (value <= 0 || value <= day.toolCalls) continue;
        state.days[key] = { ...day, toolCalls: value };
        updated += 1;
      }
      return result({ updated }, updated > 0 ? touch() : { ok: true });
    });
  }
  function setCvcDays(input = {}) {
    return run(() => {
      const source = input && typeof input === "object" ? input : {};
      const days = source.days && typeof source.days === "object" ? source.days : {};
      const cvc = state.cvc;
      for (const [key, value] of Object.entries(days)) {
        const count = DAY_RE.test(key) ? toInt(value) : 0;
        if (count <= 0) continue;
        cvc.days[key] = Math.max(toInt(cvc.days[key]), count);
        state.days[key] = { ...(state.days[key] || emptyBucket()), cvc: Math.max(toInt(state.days[key] && state.days[key].cvc), count) };
      }
      cvc.revisionCount = Math.max(cvc.revisionCount, toInt(source.revisionCount));
      const mtime = Number(source.lastScanMtime);
      if (Number.isFinite(mtime) && mtime > cvc.lastScanMtime) cvc.lastScanMtime = mtime;
      // Старый скан не должен откатывать метку последнего скана назад.
      const nextAt = stampMs(source.lastScanAt);
      if (nextAt !== null) {
        const prevAt = stampMs(cvc.lastScanAt);
        if (prevAt === null || nextAt >= prevAt) cvc.lastScanAt = source.lastScanAt;
      }
      return result({ revisionCount: cvc.revisionCount }, touch());
    });
  }
  function updateDay(key, patch) {
    return run(() => {
      if (!DAY_RE.test(String(key || ""))) return { ok: false, error: "Некорректная дата" };
      if (!patch || typeof patch !== "object") return { ok: false, error: "Некорректные данные дня" };
      const day = state.days[key] || emptyBucket();
      for (const field of FIELDS) day[field] = Math.max(day[field], toInt(patch[field]));
      state.days[key] = day;
      return result({ day: key, value: { ...day } }, touch());
    });
  }
  /** Копия словаря в окне; окно по месяцу сравнивается как "YYYY-MM". */
  function pick(source, from, to, copy) {
    const out = {};
    for (const [key, value] of Object.entries(source)) if (!(from && key < from) && !(to && key > to)) out[key] = copy ? { ...value } : value;
    return out;
  }
  /** range: число дней, "YYYY-MM-DD" (от даты) либо {from,to,days}; без него — всё. */
  function getActivity(range) {
    const today = localDateKey();
    const input = range && typeof range === "object" ? range : {};
    const to = typeof input.to === "string" && DAY_RE.test(input.to) ? input.to : today;
    const days = typeof range === "number" ? toInt(range) : toInt(input.days);
    const from = typeof range === "string" && DAY_RE.test(range) ? range : days > 0 ? shiftDay(to, -days + 1) : typeof input.from === "string" && DAY_RE.test(input.from) ? input.from : null;
    return {
      days: pick(state.days, from, to, true),
      months: pick(state.months, from ? from.slice(0, 7) : null, to ? to.slice(0, 7) : null, true),
      totals: { ...state.totals },
      cvc: { ...state.cvc, days: pick(state.cvc.days, from, to, false) },
    };
  }
  load();
  return { recordOpen, backfillToolCalls, setCvcDays, updateDay, getActivity };
}
module.exports = { createActivityStore, localDateKey };
