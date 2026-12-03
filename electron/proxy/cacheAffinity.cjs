/**
 * Prompt-cache affinity for huge chats.
 *
 * Why: upstream prompt caches (Anthropic cache_control, OpenAI/Codex
 * prompt_cache_key, xAI conv-id, Gemini sessions) are scoped to ONE account and
 * keyed by a stable conversation id. Official clients (Claude Code, Codex CLI)
 * always send the same id and stay on one account, so turn N+1 only prefills
 * the new delta. The proxy used to:
 *   - spread consecutive turns of one chat across accounts (least-in-flight),
 *   - send no cache key / random session ids,
 * so every turn re-prefilled the whole 400–500k token context from scratch.
 *
 * This module derives a stable conversation key from the immutable head of a
 * chat (system prompt + first user message) and remembers which account served
 * it last, so the router can keep the chat on a warm cache.
 */

const crypto = require("crypto");
const { contentToText } = require("./openaiFormat.cjs");

/** How long an account stays "warm" for a conversation (provider caches live 5m–1h). */
const AFFINITY_TTL_MS = 60 * 60_000;
const AFFINITY_LIMIT = 5000;
/** Only the head of long texts is hashed — keeps keying O(1) for 500k-token chats. */
const HEAD_CHARS = 16_384;
/** Node timers (and AbortSignal.timeout) overflow above this — a bigger value fires at once. */
const MAX_TIMER_MS = 2_147_483_647;
/** How often the affinity map is swept for entries that already outlived the TTL. */
const SWEEP_INTERVAL_MS = 60_000;

const affinity = new Map(); // convKey -> { accountId, at }
let lastSweepAt = 0;

function headOf(text) {
  const s = String(text || "");
  return s.length > HEAD_CHARS ? `${s.slice(0, HEAD_CHARS)}#len=${s.length}` : s;
}

/**
 * Stable per-conversation key. The system prompt + first user turn never change
 * while a chat grows, so every turn of the same chat maps to the same key.
 * Clients that already send their own id (prompt_cache_key / conversation_id /
 * session_id) win — that is the most precise signal. A generic `user` field is
 * deliberately NOT used: it is stable across chats and would merge conversations.
 */
function conversationKey(openaiBody) {
  if (!openaiBody || typeof openaiBody !== "object") return null;
  // Client-supplied bodies are normalized, but never trust the cached value's type:
  // a non-string here would silently become a shared affinity key for many chats.
  if (typeof openaiBody._cacheKey === "string" && openaiBody._cacheKey) return openaiBody._cacheKey;
  const raw = openaiBody._raw && typeof openaiBody._raw === "object" ? openaiBody._raw : {};
  const explicit =
    raw.prompt_cache_key ||
    raw.conversation_id ||
    raw.conversationId ||
    raw.session_id ||
    raw.sessionId ||
    raw.metadata?.conversation_id ||
    raw.metadata?.session_id ||
    null;

  let seed;
  // Numeric conversation ids are common (`session_id: 12345`) — stringify them
  // instead of falling back to the (less precise) message hash.
  const explicitText =
    typeof explicit === "string"
      ? explicit.trim()
      : typeof explicit === "number" && Number.isFinite(explicit)
        ? String(explicit)
        : "";
  if (explicitText) {
    seed = `explicit:${explicitText}`;
  } else {
    const messages = Array.isArray(openaiBody.messages) ? openaiBody.messages : [];
    const system = [];
    let firstUser = null;
    for (const m of messages) {
      if (!m) continue;
      if (m.role === "system" || m.role === "developer") {
        system.push(headOf(contentToText(m.content)));
        continue;
      }
      if (m.role === "user") {
        firstUser = headOf(contentToText(m.content));
        break;
      }
    }
    if (firstUser == null && !system.length) return null;
    seed = `conv:${system.join("\n")}\u0000${firstUser || ""}`;
  }
  const key = crypto.createHash("sha256").update(seed).digest("hex");
  try {
    Object.defineProperty(openaiBody, "_cacheKey", { value: key, enumerable: false });
  } catch {
    /* frozen body — just recompute next time */
  }
  return key;
}

/** RFC4122-shaped UUID (v4 layout) derived from a hex key — official CLIs send UUIDs. */
function uuidFromKey(key, salt = "") {
  // Without a conversation key every chat would hash the same "salt:" prefix and
  // share one upstream prompt_cache_key; a null result lets callers skip it.
  if (key == null || key === "") return null;
  const hex = crypto.createHash("sha256").update(`${salt}:${key}`).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}

function scopedKey(providerId, convKey) {
  return `${providerId || "?"}|${convKey}`;
}

function getAffinity(providerId, convKey, now = Date.now()) {
  if (!convKey) return null;
  const k = scopedKey(providerId, convKey);
  const row = affinity.get(k);
  if (!row) return null;
  if (now - row.at > AFFINITY_TTL_MS) {
    affinity.delete(k);
    return null;
  }
  return row.accountId;
}

/** Drop entries that outlived the TTL so live chats are not evicted in their favour. */
function pruneExpired(now) {
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return 0;
  lastSweepAt = now;
  let removed = 0;
  for (const [k, row] of affinity) {
    if (!row || !Number.isFinite(row.at) || now - row.at > AFFINITY_TTL_MS) {
      affinity.delete(k);
      removed += 1;
    }
  }
  return removed;
}

function setAffinity(providerId, convKey, accountId, now = Date.now()) {
  if (!convKey || !accountId) return;
  const at = Number.isFinite(now) ? now : Date.now();
  const k = scopedKey(providerId, convKey);
  // Re-insert to keep Map order = LRU order.
  affinity.delete(k);
  if (affinity.size >= AFFINITY_LIMIT) {
    // Only sweep when the map is actually full (it is capped), and at most once a
    // minute, so the insert stays O(1) for normal traffic.
    pruneExpired(at);
    if (affinity.size >= AFFINITY_LIMIT) {
      const oldest = affinity.keys().next().value;
      if (oldest !== undefined) affinity.delete(oldest);
    }
  }
  affinity.set(k, { accountId, at });
}

function clearAffinity(providerId, convKey) {
  if (!convKey) return;
  affinity.delete(scopedKey(providerId, convKey));
}

function _resetForTests() {
  affinity.clear();
  lastSweepAt = 0;
}

/**
 * Size-aware timeouts: a cold 500k-token prefill can take minutes before the
 * first byte. Fixed 60s/90s limits used to kill the attempt and fail over to
 * ANOTHER account (cold cache again), which is the worst possible spiral.
 */
function toFiniteNumber(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function scaledTimeoutMs(baseMs, requestChars, { perKTokensMs = 300, maxMs = 300_000 } = {}) {
  // Never return NaN/Infinity: NaN makes setTimeout/AbortSignal fire immediately and
  // values above the 32-bit timer limit overflow to ~1 ms — both abort live requests.
  const base = Math.min(MAX_TIMER_MS, Math.max(1000, toFiniteNumber(baseMs, 0)));
  const perK = Math.max(0, toFiniteNumber(perKTokensMs, 300));
  const cap = Math.max(0, toFiniteNumber(maxMs, 300_000));
  const approxTokens = Math.max(0, toFiniteNumber(requestChars, 0)) / 4;
  const extra = (approxTokens / 1000) * perK;
  const limit = Math.max(base, cap); // the cap never shrinks a explicitly larger base
  return Math.round(Math.min(MAX_TIMER_MS, Math.min(limit, base + extra)));
}

module.exports = {
  conversationKey,
  uuidFromKey,
  getAffinity,
  setAffinity,
  clearAffinity,
  scaledTimeoutMs,
  AFFINITY_TTL_MS,
  _resetForTests,
};
