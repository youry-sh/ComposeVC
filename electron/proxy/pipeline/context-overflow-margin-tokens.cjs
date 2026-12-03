

/** Headroom left under the model window when max_tokens is shrunk after an overflow. */
const CONTEXT_OVERFLOW_MARGIN_TOKENS = 1_024;

/** Below this output budget a clamp is useless — the history itself must be compacted. */
const MIN_CLAMPED_OUTPUT_TOKENS = 4_096;


/**
 * Cheap O(messages) size estimate (chars) of a hub-format request — used to scale
 * timeouts for huge chats without re-serializing the 2+ MB body.
 */
function approxRequestChars(openaiBody) {
  let n = 0;
  const msgs = Array.isArray(openaiBody?.messages) ? openaiBody.messages : [];
  for (const m of msgs) {
    if (!m) continue;
    const c = m.content;
    if (typeof c === "string") n += c.length;
    else if (Array.isArray(c)) {
      for (const p of c) {
        if (typeof p === "string") n += p.length;
        else if (p && typeof p.text === "string") n += p.text.length;
      }
    }
    if (typeof m.reasoning_content === "string") n += m.reasoning_content.length;
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        const a = tc?.function?.arguments;
        if (typeof a === "string") n += a.length;
      }
    }
  }
  return n;
}


/** Usage → cached prompt tokens (OpenAI / Responses / Anthropic / Gemini shapes). */
function cachedTokensOf(usage) {
  if (!usage || typeof usage !== "object") return null;
  const v =
    usage.prompt_tokens_details?.cached_tokens ??
    usage.input_tokens_details?.cached_tokens ??
    usage.cache_read_input_tokens ??
    usage.cachedContentTokenCount ??
    usage.prompt_cache_hit_tokens ??
    null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}


/**
 * Anthropic prompt caching: mark the stable prefix so turn N+1 only prefills the
 * delta. Breakpoints: end of system + last two message turns (≤ 4 total, API max).
 */
function addAnthropicCacheBreakpoints(body) {
  if (!body || typeof body !== "object") return body;
  const CC = { type: "ephemeral" };
  const markable = (b) =>
    b && typeof b === "object" && b.type !== "thinking" && b.type !== "redacted_thinking" &&
    !(b.type === "text" && !b.text);
  let used = 0;
  if (typeof body.system === "string" && body.system) {
    body.system = [{ type: "text", text: body.system, cache_control: CC }];
    used++;
  } else if (Array.isArray(body.system) && body.system.length) {
    const last = body.system[body.system.length - 1];
    if (last && typeof last === "object") {
      if (!last.cache_control) last.cache_control = CC;
      used++;
    }
  }
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  let marks = 0;
  for (let i = msgs.length - 1; i >= 0 && marks < 2 && used + marks < 4; i--) {
    const m = msgs[i];
    if (!m) continue;
    if (typeof m.content === "string") {
      if (!m.content) continue;
      m.content = [{ type: "text", text: m.content }];
    }
    if (!Array.isArray(m.content)) continue;
    for (let j = m.content.length - 1; j >= 0; j--) {
      const b = m.content[j];
      if (!markable(b)) continue;
      if (!b.cache_control) b.cache_control = CC;
      marks++;
      break;
    }
  }
  return body;
}


/** Max wait for upstream headers before rotating to next account (ms). */
const FAILOVER_CONNECT_TIMEOUT_MS = 30_000; // was 60s: a dead upstream held the chat a full minute before failover

/** Keep a picked account out of the pool while its upstream attempt is in flight. */
const ACCOUNT_LEASE_TTL_MS = 45_000;

/** Soft cap so one hung key does not burn the whole attempt budget. */
const MAX_FAILOVER_ATTEMPTS = 10000;

/** Default cap for credentials tried by one client request. */
const DEFAULT_MAX_RETRY_CREDENTIALS = 50;

/** Min attempts even with a tiny account pool (allows multi-round recycle). */
const MIN_FAILOVER_ATTEMPTS = 8;

const MAX_CLEAN_EMPTY_RETRIES = 5;

/** Retry-After handed to the client when every attempt died on upstream capacity. */
const CAPACITY_RETRY_AFTER_SEC = 60;
module.exports = { CONTEXT_OVERFLOW_MARGIN_TOKENS, MIN_CLAMPED_OUTPUT_TOKENS, approxRequestChars, cachedTokensOf, addAnthropicCacheBreakpoints, FAILOVER_CONNECT_TIMEOUT_MS, ACCOUNT_LEASE_TTL_MS, MAX_FAILOVER_ATTEMPTS, DEFAULT_MAX_RETRY_CREDENTIALS, MIN_FAILOVER_ATTEMPTS, MAX_CLEAN_EMPTY_RETRIES, CAPACITY_RETRY_AFTER_SEC };
