/**
 * Persistent proxy usage aggregation (all providers).
 * Token counters use decimal strings so totals can grow past Number.MAX_SAFE_INTEGER
 * (billions / trillions) without precision loss.
 */

const fs = require("fs");
const path = require("path");

const DIR = "proxy";
const FILE = "usage-stats.json";

const listeners = new Set();
const forwardRecordListeners = new Set();
let forwardMode = false;
let cache = null;
let userDataPath = null;
let saveTimer = null;
let dirty = false;
// Bumped on every mutation of `cache`; publicView() is memoized against it
// because the UI polls it several times a second and it deep-clones + sorts.
let version = 0;
let viewMemo = null;
// mtime of usage-stats.json as last read/written by THIS process. When another
// process (an external proxy, or the app while we are the child) rewrites the
// file, syncFromDisk() notices the change and reloads the cache.
let diskMtime = 0;
let syncTimer = null;

/**
 * Forward mode (used by the standalone proxy child process):
 * record() does NOT touch the local cache/disk — each entry is forwarded to
 * the listeners instead, and the APP process (single disk writer) aggregates.
 */
function setForwardMode(v) {
  forwardMode = Boolean(v);
}

function onForwardRecord(fn) {
  forwardRecordListeners.add(fn);
  return () => forwardRecordListeners.delete(fn);
}

function emptyTotals() {
  return {
    requests: "0",
    promptTokens: "0",
    completionTokens: "0",
    totalTokens: "0",
    reasoningTokens: "0",
    cacheReadTokens: "0",
    cacheCreationTokens: "0",
    streamRequests: "0",
    jsonRequests: "0",
    errorRequests: "0",
  };
}

const MAX_DAILY_DAYS = 180;
const MAX_HOURLY_DAYS = 21;
const MAX_RECENT_EVENTS = 600;

function emptyStats() {
  return {
    version: 1,
    totals: emptyTotals(),
    byModel: {},
    byProvider: {},
    byKey: {},
    byDay: {},
    byDayHour: {},
    recentEvents: [],
    updatedAt: 0,
    createdAt: Date.now(),
  };
}

/** Local YYYY-MM-DD key so charts align with the user's calendar day. */
function localDayKey(ts) {
  const d = new Date(Number(ts) || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function localHourKey(ts) {
  const d = new Date(Number(ts) || Date.now());
  return String(d.getHours()).padStart(2, "0");
}

function emptyDayBucket() {
  return {
    requests: "0",
    totalTokens: "0",
    promptTokens: "0",
    completionTokens: "0",
    errorRequests: "0",
  };
}

function normalizeDayBucket(raw) {
  const base = emptyDayBucket();
  if (!raw || typeof raw !== "object") return base;
  for (const k of Object.keys(base)) {
    const v = raw[k];
    base[k] = isDigits(String(v ?? "0")) ? String(v) : toBig(v).toString();
  }
  return base;
}

function pruneMapByKey(obj, limit) {
  const keys = Object.keys(obj);
  if (keys.length <= limit) return;
  keys.sort();
  const drop = keys.length - limit;
  for (let i = 0; i < drop; i += 1) {
    delete obj[keys[i]];
  }
}

/** Start of the UTC day for a timestamp — the window key limits are counted in. */
function dayKey(ts) {
  const d = new Date(Number(ts) || Date.now());
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function statsPath(ud) {
  return path.join(ud, DIR, FILE);
}

function isDigits(s) {
  return typeof s === "string" && /^\d+$/.test(s);
}

function toBig(v) {
  if (typeof v === "bigint") return v < 0n ? 0n : v;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return 0n;
    if (v > Number.MAX_SAFE_INTEGER) return BigInt(Math.trunc(v));
    return BigInt(Math.trunc(v));
  }
  if (typeof v === "string") {
    const t = v.trim().replace(/[,_\s]/g, "");
    if (!t || t === "0") return 0n;
    if (/^\d+$/.test(t)) return BigInt(t);
    const n = Number(t);
    if (Number.isFinite(n) && n > 0) return BigInt(Math.trunc(n));
    return 0n;
  }
  return 0n;
}

function addStr(a, b) {
  return (toBig(a) + toBig(b)).toString();
}

function normalizeBucket(raw) {
  const base = emptyTotals();
  if (!raw || typeof raw !== "object") return base;
  for (const k of Object.keys(base)) {
    const v = raw[k];
    base[k] = isDigits(String(v ?? "0")) ? String(v) : toBig(v).toString();
  }
  return base;
}

function normalizeStats(raw) {
  const base = emptyStats();
  if (!raw || typeof raw !== "object") return base;
  const out = {
    version: 1,
    totals: normalizeBucket(raw.totals),
    byModel: {},
    byProvider: {},
    byKey: {},
    byDay: {},
    byDayHour: {},
    recentEvents: [],
    updatedAt: Number(raw.updatedAt) || 0,
    createdAt: Number(raw.createdAt) || Date.now(),
  };
  if (raw.byModel && typeof raw.byModel === "object") {
    for (const [k, v] of Object.entries(raw.byModel)) {
      if (!k) continue;
      out.byModel[String(k)] = normalizeBucket(v);
    }
  }
  if (raw.byProvider && typeof raw.byProvider === "object") {
    for (const [k, v] of Object.entries(raw.byProvider)) {
      if (!k) continue;
      out.byProvider[String(k)] = normalizeBucket(v);
    }
  }
  if (raw.byKey && typeof raw.byKey === "object") {
    for (const [k, v] of Object.entries(raw.byKey)) {
      if (!k || !v || typeof v !== "object" || Array.isArray(v)) continue;
      out.byKey[String(k)] = {
        day: typeof v.day === "string" ? v.day : "",
        bucket: normalizeBucket(v.bucket),
      };
    }
  }
  if (raw.byDay && typeof raw.byDay === "object" && !Array.isArray(raw.byDay)) {
    for (const [k, v] of Object.entries(raw.byDay)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
      out.byDay[k] = normalizeDayBucket(v);
    }
    pruneMapByKey(out.byDay, MAX_DAILY_DAYS);
  }
  if (raw.byDayHour && typeof raw.byDayHour === "object" && !Array.isArray(raw.byDayHour)) {
    for (const [day, hours] of Object.entries(raw.byDayHour)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !hours || typeof hours !== "object") continue;
      const cleanHours = {};
      for (const [hr, cell] of Object.entries(hours)) {
        if (!/^\d{2}$/.test(hr) || !cell || typeof cell !== "object") continue;
        cleanHours[hr] = {
          r: Math.max(0, Math.trunc(Number(cell.r) || 0)),
          t: Math.max(0, Math.trunc(Number(cell.t) || 0)),
          e: Math.max(0, Math.trunc(Number(cell.e) || 0)),
        };
      }
      out.byDayHour[day] = cleanHours;
    }
    pruneMapByKey(out.byDayHour, MAX_HOURLY_DAYS);
  }
  if (Array.isArray(raw.recentEvents)) {
    out.recentEvents = raw.recentEvents
      .slice(-MAX_RECENT_EVENTS)
      .filter((ev) => ev && typeof ev === "object" && Number.isFinite(Number(ev.ts)))
      .map((ev) => ({
        ts: Math.trunc(Number(ev.ts)),
        model: String(ev.model || "unknown").slice(0, 120),
        providerId: String(ev.providerId || "unknown").slice(0, 64),
        tokens: Math.max(0, Math.trunc(Number(ev.tokens) || 0)),
        promptTokens: Math.max(0, Math.trunc(Number(ev.promptTokens) || 0)),
        completionTokens: Math.max(0, Math.trunc(Number(ev.completionTokens) || 0)),
        stream: Boolean(ev.stream),
        error: Boolean(ev.error),
      }));
  }
  return out;
}

function emit(stats) {
  for (const fn of listeners) {
    try {
      fn(stats);
    } catch {
      /* */
    }
  }
}

function scheduleSave() {
  dirty = true;
  if (!userDataPath) return;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushSave();
  }, 400);
}

async function flushSave() {
  if (!userDataPath || !cache || !dirty) return;
  dirty = false;
  try {
    const dir = path.join(userDataPath, DIR);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmp = statsPath(userDataPath) + ".tmp";
    const file = statsPath(userDataPath);
    await fs.promises.writeFile(tmp, JSON.stringify(cache, null, 2), "utf8");
    await fs.promises.rename(tmp, file);
    diskMtime = (await fs.promises.stat(file)).mtimeMs;
  } catch {
    dirty = true;
  }
}

async function init(ud) {
  userDataPath = ud;
  if (cache) return cache;
  try {
    const raw = await fs.promises.readFile(statsPath(ud), "utf8");
    cache = normalizeStats(JSON.parse(raw));
    version += 1;
    diskMtime = (await fs.promises.stat(statsPath(ud)).catch(() => ({ mtimeMs: 0 }))).mtimeMs;
  } catch {
    cache = emptyStats();
    version += 1;
    dirty = true;
    scheduleSave();
  }
  return cache;
}

/**
 * Reload the cache when usage-stats.json was rewritten by another process.
 * Skipped while this process has unsaved changes so its own records win.
 * Returns true when the cache changed (listeners are notified).
 */
async function syncFromDisk() {
  if (!userDataPath || dirty || saveTimer) return false;
  try {
    const file = statsPath(userDataPath);
    const stat = await fs.promises.stat(file);
    if (stat.mtimeMs === diskMtime) return false;
    const raw = await fs.promises.readFile(file, "utf8");
    if (dirty || saveTimer) return false;
    cache = normalizeStats(JSON.parse(raw));
    diskMtime = stat.mtimeMs;
    version += 1;
    emit(getSnapshot());
    return true;
  } catch {
    return false;
  }
}

/** Poll the stats file so counters written by an external proxy reach the UI. */
function startDiskSync(ms = 2000) {
  if (syncTimer) return;
  syncTimer = setInterval(() => void syncFromDisk(), Math.max(500, ms | 0));
  if (typeof syncTimer.unref === "function") syncTimer.unref();
}

function getSnapshot() {
  if (!cache) cache = emptyStats();
  // deep-ish clone for IPC safety
  return JSON.parse(JSON.stringify(cache));
}

/**
 * Light accessor for long-running pollers: only the aggregate counters, without
 * cloning `byModel` / `byProvider`. Used by the traffic snapshot writer.
 */
function getTotals() {
  const totals = cache && cache.totals ? cache.totals : emptyTotals();
  return { ...totals };
}

function bumpBucket(bucket, delta) {
  bucket.requests = addStr(bucket.requests, delta.requests || 0);
  bucket.promptTokens = addStr(bucket.promptTokens, delta.promptTokens || 0);
  bucket.completionTokens = addStr(bucket.completionTokens, delta.completionTokens || 0);
  bucket.totalTokens = addStr(bucket.totalTokens, delta.totalTokens || 0);
  bucket.reasoningTokens = addStr(bucket.reasoningTokens, delta.reasoningTokens || 0);
  bucket.cacheReadTokens = addStr(bucket.cacheReadTokens, delta.cacheReadTokens || 0);
  bucket.cacheCreationTokens = addStr(bucket.cacheCreationTokens, delta.cacheCreationTokens || 0);
  if (delta.stream) bucket.streamRequests = addStr(bucket.streamRequests, 1);
  if (delta.json) bucket.jsonRequests = addStr(bucket.jsonRequests, 1);
  if (delta.error) bucket.errorRequests = addStr(bucket.errorRequests, 1);
}

/**
 * OmniRoute-aligned token accounting (see OmniRoute src/lib/usage/tokenAccounting.ts
 * + computeBillableTokens): per-request context, no double-count of cache breakdown.
 *
 * Rules:
 * - Prefer prompt_tokens when present (already full OpenAI-normalized input).
 * - Claude-style input_tokens is non-cached only → add cache_read + cache_creation.
 * - Output = completion_tokens || output_tokens.
 * - Reasoning from completion_tokens_details.reasoning_tokens / reasoning_tokens.
 * - Billable total = input + output + reasoning (cache is inside input, not added again).
 */
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function getPromptTokenDetails(tokens) {
  const r = asRecord(tokens);
  const promptDetails = asRecord(r.prompt_tokens_details);
  if (Object.keys(promptDetails).length > 0) return promptDetails;
  return asRecord(r.input_tokens_details);
}

function getPromptCacheReadTokens(tokens) {
  const r = asRecord(tokens);
  const d = getPromptTokenDetails(r);
  return toBig(
    r.cacheRead ??
      r.cache_read_input_tokens ??
      r.cached_tokens ??
      r.prompt_cache_hit_tokens ??
      d.cached_tokens ??
      0
  );
}

function getPromptCacheCreationTokens(tokens) {
  const r = asRecord(tokens);
  const d = getPromptTokenDetails(r);
  return toBig(
    r.cacheCreation ??
      r.cache_creation_input_tokens ??
      d.cache_creation_tokens ??
      0
  );
}

/** True total input tokens for one request (context), OmniRoute getLoggedInputTokens. */
function getLoggedInputTokens(tokens) {
  const r = asRecord(tokens);
  if (r.input != null) return toBig(r.input);
  // Prefer prompt_tokens: translators already put full input there; do NOT re-add cache.
  // prompt_tokens_str keeps BigInt-safe values across stream merges.
  if (r.prompt_tokens_str != null) return toBig(r.prompt_tokens_str);
  if (r.prompt_tokens != null) return toBig(r.prompt_tokens);
  if (r.promptTokens != null) return toBig(r.promptTokens);
  if (r.promptTokenCount != null) return toBig(r.promptTokenCount);
  if (r.input_tokens != null) {
    // Anthropic: input_tokens is non-cached portion only
    return (
      toBig(r.input_tokens) +
      toBig(r.cache_read_input_tokens) +
      toBig(r.cache_creation_input_tokens)
    );
  }
  return 0n;
}

function getLoggedOutputTokens(tokens) {
  const r = asRecord(tokens);
  if (r.output != null) return toBig(r.output);
  if (r.completion_tokens_str != null) return toBig(r.completion_tokens_str);
  return toBig(
    r.completion_tokens ??
      r.output_tokens ??
      r.completionTokens ??
      r.candidatesTokenCount ??
      0
  );
}

function getReasoningTokens(tokens) {
  const r = asRecord(tokens);
  const details = asRecord(r.completion_tokens_details);
  const outDetails = asRecord(r.output_tokens_details);
  return toBig(
    r.reasoning ??
      r.reasoning_tokens ??
      details.reasoning_tokens ??
      outDetails.reasoning_tokens ??
      r.thoughtsTokenCount ??
      0
  );
}

/**
 * Reasoning the provider reports OUTSIDE completion_tokens: Gemini's
 * thoughtsTokenCount or a bare top-level reasoning field. OpenAI-style
 * `completion_tokens_details.reasoning_tokens` is a subset of completion.
 */
function reasoningOutsideCompletion(usage) {
  const r = asRecord(usage);
  const details = asRecord(r.completion_tokens_details);
  const outDetails = asRecord(r.output_tokens_details);
  if (details.reasoning_tokens != null || outDetails.reasoning_tokens != null) return false;
  return r.thoughtsTokenCount != null || r.reasoning_tokens != null || r.reasoning != null;
}

/**
 * Normalize OpenAI/Claude/Gemini usage for one completed request.
 * Returns BigInt fields for durable aggregation.
 */
function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object") {
    return {
      promptTokens: 0n,
      completionTokens: 0n,
      totalTokens: 0n,
      reasoningTokens: 0n,
      cacheReadTokens: 0n,
      cacheCreationTokens: 0n,
    };
  }
  // Gemini usageMetadata passthrough
  if (usage.usageMetadata && typeof usage.usageMetadata === "object") {
    return normalizeUsage({
      prompt_tokens: usage.usageMetadata.promptTokenCount,
      completion_tokens: usage.usageMetadata.candidatesTokenCount,
      reasoning_tokens: usage.usageMetadata.thoughtsTokenCount,
      total_tokens: usage.usageMetadata.totalTokenCount,
    });
  }

  const prompt = getLoggedInputTokens(usage);
  const completion = getLoggedOutputTokens(usage);
  const reasoning = getReasoningTokens(usage);
  const cacheRead = getPromptCacheReadTokens(usage);
  const cacheCreation = getPromptCacheCreationTokens(usage);

  // Billable total = input + output. Reasoning is already inside completion for
  // OpenAI-style usage, so adding it again would inflate every request; only
  // Gemini-style separate thoughts are added on top.
  let total = prompt + completion + (reasoningOutsideCompletion(usage) ? reasoning : 0n);
  const reported = toBig(
    usage.total_tokens_str ?? usage.total_tokens ?? usage.totalTokens ?? usage.totalTokenCount ?? 0
  );
  // If provider reported a larger total (e.g. includes something we missed), take max.
  if (reported > total) total = reported;

  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: total,
    reasoningTokens: reasoning,
    cacheReadTokens: cacheRead,
    cacheCreationTokens: cacheCreation,
  };
}

/**
 * Record one completed proxy request (all providers).
 * @param {{ model?: string, providerId?: string, usage?: object|null, stream?: boolean, error?: boolean }} entry
 */
function record(entry = {}) {
  if (forwardMode) {
    // Standalone child: forward the entry to the app process (single writer).
    const copy = { ...entry };
    for (const fn of forwardRecordListeners) {
      try {
        fn(copy);
      } catch {
        /* */
      }
    }
    return getSnapshot();
  }
  if (!cache) cache = emptyStats();
  const usage = normalizeUsage(entry.usage);
  const model = String(entry.model || entry.clientModel || "unknown").trim() || "unknown";
  const providerId = String(entry.providerId || entry.provider || "unknown").trim() || "unknown";
  const delta = {
    requests: 1,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    reasoningTokens: usage.reasoningTokens || 0n,
    cacheReadTokens: usage.cacheReadTokens || 0n,
    cacheCreationTokens: usage.cacheCreationTokens || 0n,
    stream: Boolean(entry.stream),
    json: !entry.stream && !entry.error,
    error: Boolean(entry.error),
  };

  bumpBucket(cache.totals, delta);

  if (!cache.byModel[model]) cache.byModel[model] = emptyTotals();
  bumpBucket(cache.byModel[model], delta);

  if (!cache.byProvider[providerId]) cache.byProvider[providerId] = emptyTotals();
  bumpBucket(cache.byProvider[providerId], delta);

  const now = Date.now();
  const apiKeyId = String(entry.apiKeyId || "").trim();
  if (apiKeyId) {
    // Only today's window is kept — that is the span key limits are enforced in.
    const today = dayKey(now);
    const prev = cache.byKey[apiKeyId];
    const bucket = prev && prev.day === today ? prev.bucket : emptyTotals();
    bumpBucket(bucket, delta);
    cache.byKey[apiKeyId] = { day: today, bucket };
  }

  // Daily, hourly and recent-request series for Usage tab visualizations.
  const localDay = localDayKey(now);
  const localHour = localHourKey(now);
  if (!cache.byDay || typeof cache.byDay !== "object") cache.byDay = {};
  if (!cache.byDay[localDay]) {
    cache.byDay[localDay] = emptyDayBucket();
    pruneMapByKey(cache.byDay, MAX_DAILY_DAYS);
  }
  const dayRow = cache.byDay[localDay];
  dayRow.requests = addStr(dayRow.requests, delta.requests);
  dayRow.totalTokens = addStr(dayRow.totalTokens, delta.totalTokens);
  dayRow.promptTokens = addStr(dayRow.promptTokens, delta.promptTokens);
  dayRow.completionTokens = addStr(dayRow.completionTokens, delta.completionTokens);
  if (delta.error) dayRow.errorRequests = addStr(dayRow.errorRequests, 1);

  if (!cache.byDayHour || typeof cache.byDayHour !== "object") cache.byDayHour = {};
  if (!cache.byDayHour[localDay]) {
    cache.byDayHour[localDay] = {};
    pruneMapByKey(cache.byDayHour, MAX_HOURLY_DAYS);
  }
  const hourCell = cache.byDayHour[localDay][localHour] || { r: 0, t: 0, e: 0 };
  const safeTokNum = Number(delta.totalTokens > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : delta.totalTokens);
  const safePromptNum = Number(delta.promptTokens > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : delta.promptTokens);
  const safeCompNum = Number(delta.completionTokens > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : delta.completionTokens);
  hourCell.r += 1;
  hourCell.t += safeTokNum;
  if (delta.error) hourCell.e += 1;
  cache.byDayHour[localDay][localHour] = hourCell;

  if (!Array.isArray(cache.recentEvents)) cache.recentEvents = [];
  cache.recentEvents.push({
    ts: now,
    model: model.slice(0, 120),
    providerId: providerId.slice(0, 64),
    tokens: safeTokNum,
    promptTokens: safePromptNum,
    completionTokens: safeCompNum,
    stream: delta.stream,
    error: delta.error,
  });
  if (cache.recentEvents.length > MAX_RECENT_EVENTS) {
    cache.recentEvents.splice(0, cache.recentEvents.length - MAX_RECENT_EVENTS);
  }

  cache.updatedAt = now;
  version += 1;
  scheduleSave();
  const snap = getSnapshot();
  emit(snap);
  return snap;
}

/** Zero only one API key's daily window (per-key "reset usage"). */
async function resetKey(keyId) {
  const id = String(keyId || "").trim();
  if (!cache || !id || !cache.byKey[id]) return getKeyDay(id);
  cache.byKey[id] = { day: dayKey(Date.now()), bucket: emptyTotals() };
  version += 1;
  dirty = true;
  await flushSave();
  emit(getSnapshot());
  return getKeyDay(id);
}

async function reset() {
  cache = emptyStats();
  version += 1;
  dirty = true;
  await flushSave();
  const snap = getSnapshot();
  emit(snap);
  return snap;
}

function onUpdate(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Public view for UI: totals + top models sorted by total tokens / requests.
 */
function publicView(limitModels = 40) {
  if (!cache) {
    cache = emptyStats();
    version += 1;
  }
  if (viewMemo && viewMemo.version === version && viewMemo.limit === limitModels) return viewMemo.value;
  const value = buildPublicView(limitModels);
  viewMemo = { version, limit: limitModels, value };
  return value;
}

function buildPublicView(limitModels) {
  const snap = getSnapshot();
  const models = Object.entries(snap.byModel || {})
    .map(([id, b]) => ({
      id,
      requests: b.requests,
      promptTokens: b.promptTokens,
      completionTokens: b.completionTokens,
      totalTokens: b.totalTokens,
      reasoningTokens: b.reasoningTokens || "0",
      cacheReadTokens: b.cacheReadTokens || "0",
      cacheCreationTokens: b.cacheCreationTokens || "0",
      streamRequests: b.streamRequests,
      jsonRequests: b.jsonRequests,
      errorRequests: b.errorRequests,
    }))
    .sort((a, b) => {
      const tb = toBig(b.totalTokens) - toBig(a.totalTokens);
      if (tb !== 0n) return tb > 0n ? 1 : -1;
      const rb = toBig(b.requests) - toBig(a.requests);
      if (rb !== 0n) return rb > 0n ? 1 : -1;
      return a.id.localeCompare(b.id);
    })
    .slice(0, Math.max(1, limitModels | 0));

  const providers = Object.entries(snap.byProvider || {})
    .map(([id, b]) => ({
      id,
      requests: b.requests,
      promptTokens: b.promptTokens,
      completionTokens: b.completionTokens,
      totalTokens: b.totalTokens,
      reasoningTokens: b.reasoningTokens || "0",
      cacheReadTokens: b.cacheReadTokens || "0",
      cacheCreationTokens: b.cacheCreationTokens || "0",
      streamRequests: b.streamRequests,
      jsonRequests: b.jsonRequests,
      errorRequests: b.errorRequests,
    }))
    .sort((a, b) => {
      const tb = toBig(b.totalTokens) - toBig(a.totalTokens);
      if (tb !== 0n) return tb > 0n ? 1 : -1;
      const rb = toBig(b.requests) - toBig(a.requests);
      if (rb !== 0n) return rb > 0n ? 1 : -1;
      return a.id.localeCompare(b.id);
    });

  const daily = Object.entries(snap.byDay || {})
    .map(([date, b]) => ({
      date,
      requests: b.requests || "0",
      totalTokens: b.totalTokens || "0",
      promptTokens: b.promptTokens || "0",
      completionTokens: b.completionTokens || "0",
      errorRequests: b.errorRequests || "0",
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const hourly = Object.entries(snap.byDayHour || {})
    .map(([date, hours]) => ({ date, hours }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const events = Array.isArray(snap.recentEvents) ? snap.recentEvents : [];

  return {
    totals: snap.totals,
    models,
    providers,
    daily,
    hourly,
    events,
    modelCount: Object.keys(snap.byModel || {}).length,
    providerCount: Object.keys(snap.byProvider || {}).length,
    updatedAt: snap.updatedAt,
    createdAt: snap.createdAt,
  };
}

function bigToJsonNum(v) {
  // Prefer number when safe; always also store *_str for BigInt path.
  if (v <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(v);
  return v.toString();
}

/**
 * Merge successive stream usage snapshots for ONE request (not sum of chunks).
 * Mirrors OmniRoute: take latest full counters with max() so progressive
 * completion_tokens grow while prompt_tokens stay the request context size.
 */
function mergeUsageSnapshots(prev, next) {
  const prevObj = prev && typeof prev === "object" && !Array.isArray(prev) ? prev : null;
  const nextObj = next && typeof next === "object" && !Array.isArray(next) ? next : null;
  if (!nextObj) return prevObj ? { ...prevObj } : prev || null;
  if (!prevObj) return { ...nextObj };

  const a = normalizeUsage(prevObj);
  const b = normalizeUsage(nextObj);
  const atLeast = (x, y) => (x > y ? x : y);
  const prompt = atLeast(a.promptTokens, b.promptTokens);
  const completion = atLeast(a.completionTokens, b.completionTokens);
  const reasoning = atLeast(a.reasoningTokens, b.reasoningTokens);
  const cacheRead = atLeast(a.cacheReadTokens, b.cacheReadTokens);
  const cacheCreation = atLeast(a.cacheCreationTokens, b.cacheCreationTokens);
  // Same rule as normalizeUsage: reasoning is already inside completion unless
  // the provider reports it separately, and a reported total always wins.
  const reasoningSeparate =
    reasoningOutsideCompletion(prevObj) || reasoningOutsideCompletion(nextObj);
  const sum = prompt + completion + (reasoningSeparate ? reasoning : 0n);
  const reported = atLeast(a.totalTokens, b.totalTokens);
  const total = sum > reported ? sum : reported;

  const merged = {
    ...prevObj,
    ...nextObj,
    prompt_tokens: bigToJsonNum(prompt),
    completion_tokens: bigToJsonNum(completion),
    total_tokens: bigToJsonNum(total),
    // String forms always present — normalizeUsage prefers them (BigInt-safe)
    prompt_tokens_str: prompt.toString(),
    completion_tokens_str: completion.toString(),
    total_tokens_str: total.toString(),
    reasoning_tokens: bigToJsonNum(reasoning),
    cache_read_input_tokens: bigToJsonNum(cacheRead),
    cache_creation_input_tokens: bigToJsonNum(cacheCreation),
  };

  // Mark reasoning as part of completion so a re-normalize of the merged object
  // does not add it to the total a second time.
  if (reasoning > 0n) {
    merged.completion_tokens_details = {
      ...asRecord(prevObj.completion_tokens_details),
      ...asRecord(nextObj.completion_tokens_details),
      reasoning_tokens: bigToJsonNum(reasoning),
    };
  }

  /**
   * Readers check these aliases BEFORE the *_str fields, so a later stream chunk
   * that resets them (input: 0) would hide the merged context and the request
   * would be logged with zero prompt/cache tokens. Only aliases already present
   * in one of the snapshots are written — no new fields are invented.
   */
  if (prevObj.input != null || nextObj.input != null) merged.input = bigToJsonNum(prompt);
  if (prevObj.output != null || nextObj.output != null) merged.output = bigToJsonNum(completion);
  if (prevObj.reasoning != null || nextObj.reasoning != null) merged.reasoning = bigToJsonNum(reasoning);
  if (prevObj.cacheRead != null || nextObj.cacheRead != null) merged.cacheRead = bigToJsonNum(cacheRead);
  if (prevObj.cacheCreation != null || nextObj.cacheCreation != null) {
    merged.cacheCreation = bigToJsonNum(cacheCreation);
  }

  return merged;
}

/** Today's counters for one API key (zeros when the key has no traffic today). */
function getKeyDay(keyId) {
  const entry = cache && cache.byKey ? cache.byKey[String(keyId || "")] : null;
  const today = dayKey(Date.now());
  if (!entry || entry.day !== today) return { day: today, ...emptyTotals() };
  return { day: today, ...entry.bucket };
}

module.exports = {
  init,
  record,
  getKeyDay,
  resetKey,
  dayKey,
  reset,
  getSnapshot,
  getTotals,
  publicView,
  onUpdate,
  setForwardMode,
  onForwardRecord,
  flushSave,
  syncFromDisk,
  startDiskSync,
  normalizeUsage,
  mergeUsageSnapshots,
  getLoggedInputTokens,
  getLoggedOutputTokens,
  getReasoningTokens,
  toBig,
};
