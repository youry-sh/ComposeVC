/**
 * ProfileSnapshot — единственное место, где считаются агрегаты и уровни 0..4.
 * Рендерер только рисует: series[0] «Заходы», series[1] «Чекпоинты» (calendar),
 * series[2] «Активность» (bar). Ни абсолютных путей, ни имени пользователя ОС.
 */
"use strict";
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const MAX_WINDOW_DAYS = 400;
const CHECKPOINTS = 50;
const PRESETS = new Set(["90d", "1y", "all", "custom"]);
const TYPES = new Set(["auto", "manual", "rollback"]);
const FIELDS = ["opens", "toolCalls", "cvc"];
const toInt = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);
const obj = (value) => (value && typeof value === "object" ? value : {});
const zero = () => ({ opens: 0, toolCalls: 0, cvc: 0 });
const bucketFrom = (value) => ({ opens: toInt(obj(value).opens), toolCalls: toInt(obj(value).toolCalls), cvc: toInt(obj(value).cvc) });
function localDateKey(date) {
  const d = date instanceof Date ? date : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function shiftDay(key, delta) {
  const [y, m, d] = String(key).split("-").map(Number);
  return localDateKey(new Date(y, m - 1, d + Number(delta || 0)));
}
const dayNumber = (key) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
const daysBetween = (from, to) => Math.round((dayNumber(to) - dayNumber(from)) / 86400000);
const lastDayOfMonth = (month) => `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`;
/** Уровень 0..4 по максимуму серии — считается только здесь. */
function levelOf(value, max) {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil(value / (max / 4))));
}
function seriesPoints(id, label, unit, sortIndex, kind, keys, valueOf) {
  const points = keys.map((key) => ({ key, date: key.length === 7 ? null : key, value: valueOf(key), level: 0 }));
  const max = points.reduce((acc, point) => Math.max(acc, point.value), 0);
  for (const point of points) point.level = levelOf(point.value, max);
  return { id, kind, label, unit, sortIndex, points };
}
/** Непрерывные ключи окна: дни (не больше 400) либо месяцы. */
function windowKeys(win) {
  const keys = [];
  if (win.granularity === "day") {
    for (let key = win.from; keys.length <= MAX_WINDOW_DAYS && key <= win.to; key = shiftDay(key, 1)) keys.push(key);
    return keys;
  }
  const end = win.to.slice(0, 7);
  let year = Number(win.from.slice(0, 4));
  let month = Number(win.from.slice(5, 7));
  for (let guard = 0; guard <= 480; guard += 1) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    keys.push(key);
    if (key >= end) break;
    if (month === 12) year += 1;
    month = month === 12 ? 1 : month + 1;
  }
  return keys;
}
/** range: {preset,from,to} либо строка-preset; defaultPreset — из profile.ui.calendarPreset. */
function resolveRange(input, defaultPreset) {
  const request = typeof input === "string" ? { preset: input } : obj(input);
  const preset = PRESETS.has(request.preset) ? request.preset : PRESETS.has(defaultPreset) ? defaultPreset : "90d";
  const today = localDateKey();
  if (preset === "90d") return { preset, from: shiftDay(today, -89), to: today };
  if (preset === "1y") return { preset, from: shiftDay(today, -364), to: today };
  if (preset === "all") return { preset, from: null, to: today };
  const to = DAY_RE.test(String(request.to || "")) && String(request.to) <= today ? String(request.to) : today;
  const from = DAY_RE.test(String(request.from || "")) && String(request.from) <= to ? String(request.from) : shiftDay(to, -89);
  return { preset, from, to };
}
/** Глубина ≤ 400 дней → день, иначе месяц (значения из months). */
function buildWindow(range, earliest) {
  const to = range.to;
  const from = range.from || earliest || shiftDay(to, -89);
  const start = from > to ? to : from;
  if (daysBetween(start, to) + 1 <= MAX_WINDOW_DAYS) return { preset: range.preset, from: start, to, granularity: "day" };
  return { preset: range.preset, from: `${start.slice(0, 7)}-01`, to: lastDayOfMonth(to.slice(0, 7)), granularity: "month" };
}
function mergeDays(stored, cvcStored, scanned) {
  const out = {};
  for (const [key, value] of Object.entries(obj(stored))) if (DAY_RE.test(key)) out[key] = bucketFrom(value);
  for (const source of [cvcStored, scanned]) for (const [key, value] of Object.entries(obj(source))) {
    const bucket = out[key] || zero();
    if (DAY_RE.test(key)) out[key] = { ...bucket, cvc: Math.max(bucket.cvc, toInt(value)) };
  }
  return out;
}
function mergeMonths(stored, days) {
  const out = {};
  const sums = {};
  for (const [key, value] of Object.entries(obj(stored))) if (MONTH_RE.test(key)) out[key] = bucketFrom(value);
  for (const [key, bucket] of Object.entries(days)) {
    const acc = sums[key.slice(0, 7)] || zero();
    for (const field of FIELDS) acc[field] += bucket[field];
    sums[key.slice(0, 7)] = acc;
  }
  for (const [month, acc] of Object.entries(sums)) {
    const prev = out[month] || zero();
    out[month] = Object.fromEntries(FIELDS.map((field) => [field, Math.max(prev[field], acc[field])]));
  }
  return out;
}
function checkpointsOf(cvc, cvcActivity) {
  const source = Array.isArray(cvc && cvc.checkpoints) ? cvc.checkpoints : cvcActivity && typeof cvcActivity.getCheckpoints === "function" ? cvcActivity.getCheckpoints() : [];
  return source
    .filter((item) => item && typeof item.revisionId === "string" && item.revisionId && typeof item.at === "string" && Number.isFinite(Date.parse(item.at)))
    .map((item) => ({ revisionId: item.revisionId, at: item.at, projectName: typeof item.projectName === "string" && item.projectName.trim() ? item.projectName.trim() : "Проект", type: TYPES.has(item.type) ? item.type : "auto" }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.revisionId.localeCompare(a.revisionId))
    .slice(0, CHECKPOINTS);
}
const attempt = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
const attemptSync = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
function createProfileSnapshot({ userDataPath, profileStore, profileAssets, activityStore, cvcActivity } = {}) {
  /** Относительная схема lopster-asset://, без абсолютных путей к файлам. */
  function assetOf(assetId, storedAssets) {
    if (!assetId) return null;
    const resolved = profileAssets && typeof profileAssets.resolvePath === "function" ? attemptSync(() => profileAssets.resolvePath(assetId), null) : null;
    const info = obj(resolved && resolved.meta ? resolved.meta : obj(storedAssets)[assetId]);
    return { url: `lopster-asset://${assetId}`, assetId, available: Boolean(resolved), width: toInt(info.width), height: toInt(info.height), bytes: toInt(info.bytes), mime: typeof info.mime === "string" ? info.mime : "" };
  }
  async function getSnapshot(input = {}) {
    const request = obj(input);
    const generatedAt = new Date().toISOString();
    const today = localDateKey();
    const missing = [];
    const read = attemptSync(() => (profileStore && typeof profileStore.read === "function" ? profileStore.read() : null), null);
    const storedProfile = read ? obj(read.profile) : {};
    const profileRaw = Object.keys(storedProfile).length > 0 ? storedProfile : null;
    if (!profileRaw) missing.push("profile");
    const storedAssets = obj(profileRaw && profileRaw.assets);
    const readOnly = Boolean(read && read.readOnly === true);
    const activityResult = await attempt(() => (activityStore && typeof activityStore.getActivity === "function" ? activityStore.getActivity(null) : null), null);
    if (!activityResult) missing.push("activity");
    const activity = activityResult || { days: {}, months: {}, totals: {}, cvc: {} };
    const cvc = await attempt(() => (cvcActivity && typeof cvcActivity.scan === "function" ? cvcActivity.scan({ timeoutMs: 1200, previous: obj(activity.cvc) }) : null), null);
    if (!cvc) missing.push("cvc");
    if (cvc && !cvc.stale && (toInt(cvc.revisionCount) !== toInt(obj(activity.cvc).revisionCount) || toInt(cvc.lastScanMtime) !== toInt(obj(activity.cvc).lastScanMtime)) && activityStore && typeof activityStore.setCvcDays === "function") {
      await attempt(() => activityStore.setCvcDays({ days: cvc.days, revisionCount: cvc.revisionCount, lastScanAt: cvc.lastScanAt, lastScanMtime: cvc.lastScanMtime }), null);
    }
    const days = mergeDays(obj(activity.days), obj(obj(activity.cvc).days), obj(cvc && cvc.days));
    const months = mergeMonths(obj(activity.months), days);
    let earliest = null;
    for (const key of [...Object.keys(days), ...Object.keys(months)]) {
      const day = DAY_RE.test(key) ? key : MONTH_RE.test(key) ? `${key}-01` : null;
      if (day && (!earliest || day < earliest)) earliest = day;
    }
    const raw = obj(profileRaw);
    const range = buildWindow(resolveRange(request.range, PRESETS.has(obj(raw.ui).calendarPreset) ? raw.ui.calendarPreset : "90d"), earliest);
    const useMonths = range.granularity === "month";
    const bucketOf = (key) => (useMonths ? months[key] : days[key]) || zero();
    const opensOf = (key) => toInt(bucketOf(key).opens);
    const cvcOf = (key) => toInt(bucketOf(key).cvc);
    const keys = windowKeys(range);
    const series = [
      seriesPoints("opens", "Заходы", "заходы", 0, "calendar", keys, opensOf),
      seriesPoints("cvc", "Чекпоинты", "чекпоинты", 1, "calendar", keys, cvcOf),
      seriesPoints("activity", "Активность", "заходы", 2, "bar", keys, opensOf),
    ];
    const windowDays = {};
    if (!useMonths) for (const [key, value] of Object.entries(days)) if (key >= range.from && key <= range.to) windowDays[key] = { ...value };
    const totals = {
      opens: Math.max(toInt(obj(activity.totals).opens), Object.values(days).reduce((sum, day) => sum + day.opens, 0)),
      firstDay: DAY_RE.test(String(obj(activity.totals).firstDay || "")) ? activity.totals.firstDay : earliest || null,
      revisions: Math.max(toInt(obj(activity.cvc).revisionCount), toInt(cvc && cvc.revisionCount)),
    };
    const rawFlags = obj(raw.flags);
    const nick = typeof raw.nick === "string" && raw.nick.trim() ? raw.nick.trim() : null;
    const quote = typeof raw.quote === "string" && raw.quote.trim() ? raw.quote.trim() : null;
    const avatarAssetId = typeof raw.avatarAssetId === "string" && raw.avatarAssetId ? raw.avatarAssetId : null;
    const bannerAssetId = typeof raw.bannerAssetId === "string" && raw.bannerAssetId ? raw.bannerAssetId : null;
    const profile = {
      nick,
      quote,
      avatarAssetId,
      bannerAssetId,
      flags: { snow: rawFlags.snow !== false, reducedMotionOverride: rawFlags.reducedMotionOverride === true },
      configured: Boolean(raw.configured) || Boolean(nick) || Boolean(avatarAssetId),
      avatar: assetOf(avatarAssetId, storedAssets),
      banner: assetOf(bannerAssetId, storedAssets),
    };
    const hasActivity = totals.opens > 0 || Object.values(days).some((day) => day.toolCalls > 0 || day.cvc > 0);
    const hasCvc = totals.revisions > 0 || Object.values(days).some((day) => day.cvc > 0);
    if (!missing.includes("activity") && !hasActivity) missing.push("activity");
    if (!missing.includes("cvc") && !hasCvc) missing.push("cvc");
    return {
      ok: true,
      generatedAt,
      today,
      range,
      profile,
      series,
      days: windowDays,
      checkpoints: checkpointsOf(cvc, cvcActivity),
      totals,
      missing,
      staleCvc: Boolean(cvc && cvc.stale),
      readOnly,
    };
  }
  return { getSnapshot };
}
module.exports = { createProfileSnapshot };
