/**
 * Build a readable single-line provider error from a non-OK response body.
 * JSON error envelopes ({error:{message}}) are parsed so the chat bubble shows
 * the actual reason instead of a raw JSON dump. Falls back to raw text.
 */
function formatResponseError(status, text, providerName) {
  const raw = String(text || "").trim();
  let msg = raw;
  if (raw) {
    try {
      // JSON.parse("null") is valid JSON but yields null/undefined — guard the
      // property reads below so the fallback path keeps working.
      const rawJson = JSON.parse(raw);
      if (rawJson !== null && rawJson !== undefined && typeof rawJson === "object") {
        const err = rawJson.error || rawJson;
        const candidate =
          err?.message ||
          err?.error?.message ||
          (typeof err === "string" ? err : null) ||
          rawJson.message;
        if (typeof candidate === "string" && candidate.trim()) msg = candidate.trim();
      }
    } catch {
      /* not JSON — keep raw */
    }
  }
  msg = String(msg || "").replace(/\s+/g, " ").slice(0, 600);
  return `${providerName} request failed: ${status}${msg ? ` ${msg}` : ""}`;
}

async function readResponseText(response, providerName) {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(formatResponseError(response.status, text, providerName));
  }
  return text;
}

/**
 * Incremental SSE/NDJSON decoder. It scans each received character once and
 * keeps only the unfinished line. The previous parser repeatedly split frames
 * into arrays and sliced the complete remaining buffer after every event,
 * turning large network chunks into quadratic string copying.
 */
function createEventStreamParser(onEvent, { collectEvents = true } = {}) {
  let lineBuffer = "";
  let dataParts = [];
  const events = collectEvents ? [] : null;

  const emitParsed = (data) => {
    const payload = String(data || "").trim();
    if (!payload || payload === "[DONE]") return true;
    try {
      const event = JSON.parse(payload);
      if (events) events.push(event);
      onEvent?.(event);
      return true;
    } catch {
      return false;
    }
  };

  const emitDataParts = (force = false) => {
    if (dataParts.length === 0) return true;
    const data = dataParts.length === 1 ? dataParts[0] : dataParts.join("\n");
    if (emitParsed(data)) {
      dataParts = [];
      return true;
    }
    if (force) dataParts = [];
    return false;
  };

  const processLine = (rawLine) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line) {
      emitDataParts(true);
      return;
    }
    if (line.charCodeAt(0) === 58) return; // SSE comment / keep-alive (`:`)

    if (line.startsWith("data:")) {
      const first = line.charCodeAt(5);
      const payload = line.slice(first === 32 ? 6 : 5);
      // LLM streams use one complete JSON object per data line. Parse it now
      // for lowest latency; if it is multiline JSON, retain parts until valid.
      if (dataParts.length > 0) emitDataParts(false);
      dataParts.push(payload);
      emitDataParts(false);
      return;
    }

    if (
      line.startsWith("event:") ||
      line.startsWith("id:") ||
      line.startsWith("retry:")
    ) {
      return;
    }

    // OpenAI-compatible relays sometimes send one bare JSON object per line.
    emitDataParts(true);
    emitParsed(line);
  };

  const push = (text) => {
    // Empty chunks are skipped; non-string values are coerced so a decoder
    // oddity cannot corrupt the buffer via implicit "undefined" concatenation.
    if (!text) return;
    lineBuffer += String(text);
    let cursor = 0;
    let newline = lineBuffer.indexOf("\n", cursor);
    while (newline !== -1) {
      processLine(lineBuffer.slice(cursor, newline));
      cursor = newline + 1;
      newline = lineBuffer.indexOf("\n", cursor);
    }
    // One slice per network chunk instead of one slice per SSE frame.
    if (cursor > 0) lineBuffer = lineBuffer.slice(cursor);
  };

  const finish = () => {
    if (lineBuffer) {
      processLine(lineBuffer);
      lineBuffer = "";
    }
    emitDataParts(true);
    return events || [];
  };

  return { push, finish };
}

/**
 * Consume JSON or SSE without buffering the response first. `onEvent` runs as
 * each complete SSE event arrives, so callers can forward text deltas to the
 * renderer while the upstream model is still generating. Adapters pass
 * collectEvents:false because retaining thousands of already-consumed JSON
 * objects until stream completion only increases GC pressure.
 */
async function readResponseEvents(response, providerName, onEvent, options = {}) {
  if (!response.ok) {
    const text = await response.text();
    throw new Error(formatResponseError(response.status, text, providerName));
  }

  if (!response.body?.getReader) {
    const text = await response.text();
    const events = parseJsonOrSse(text);
    for (const event of events) onEvent?.(event);
    return events;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = createEventStreamParser(onEvent, {
    collectEvents: options.collectEvents !== false,
  });

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
  } finally {
    reader.releaseLock?.();
  }
  return parser.finish();
}

const RETRYABLE_STATUS_CODES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const DEFAULT_RETRIES = 10;
const MAX_BACKOFF_MS = 15000;

function abortReason(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

/**
 * Wait that also ends as soon as the caller's AbortSignal fires, so pressing
 * "Stop" during a 15s backoff is not felt as a frozen request.
 */
function sleep(ms, signal) {
  if (!(ms > 0)) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    let timer = null;
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      reject(abortReason(signal));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

function backoffDelay(attempt) {
  return Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
}

/**
 * Servers usually say how long to wait before retrying (429/503). Honour it,
 * but never longer than our own backoff ceiling so a bogus header (or a date
 * far in the future) cannot stall a chat for minutes.
 */
function retryAfterDelay(response) {
  const header = response?.headers?.get?.("retry-after");
  if (!header) return 0;
  const text = String(header).trim();
  if (!text) return 0;
  const seconds = Number(text);
  if (Number.isFinite(seconds)) {
    return seconds > 0 ? Math.min(seconds * 1000, MAX_BACKOFF_MS) : 0;
  }
  const at = Date.parse(text);
  if (Number.isFinite(at)) return Math.min(Math.max(at - Date.now(), 0), MAX_BACKOFF_MS);
  return 0;
}

/**
 * `retries` arrives from callers/config and may be undefined, NaN, negative or
 * fractional. Normalising it keeps the loop well-defined instead of silently
 * doing zero attempts and later throwing `undefined`.
 */
function normalizeRetries(value, fallback = DEFAULT_RETRIES) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), 0), 100);
}

function isNonRetryableQuotaBody(text) {
  const t = String(text || "").toLowerCase();
  return (
    t.includes("insufficient_quota") ||
    t.includes("exceeded your current quota") ||
    t.includes("billing details") ||
    t.includes("check your plan and billing") ||
    t.includes("all_accounts_blocked") ||
    t.includes("all accounts are rate-limited") ||
    t.includes("all accounts are rate limited") ||
    t.includes("quota-exhausted") ||
    t.includes("quota exhausted") ||
    t.includes("auth in short cooldown") ||
    t.includes("balance exhausted") ||
    t.includes("usage balance") ||
    t.includes("insufficient balance") ||
    t.includes("credits exhausted") ||
    t.includes("credit exhausted") ||
    t.includes("payment required") ||
    t.includes("grok build usage") ||
    // Proxy may wrap invalid_model as 429 in edge cases — never retry
    t.includes("invalid_model") ||
    t.includes("invalid model") ||
    t.includes("select a different model to continue")
  );
}

/**
 * ChatGPT "Trusted Access for Cyber" gate surfaced by the proxy as
 * { error: { type: "content_policy", code: "cyber_flag" } } (HTTP 502).
 * The rejection is content-based and identical on every account — retrying
 * just burns the attempt budget and delays the flag in the chat. Return as-is.
 */
function isNonRetryableCyberBody(text) {
  const t = String(text || "").toLowerCase();
  return (
    t.includes("cyber_flag") ||
    t.includes("trusted access for cyber") ||
    t.includes("cybersecurity risk") ||
    t.includes("content was flagged")
  );
}

function summarizeBody(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  try {
    const json = JSON.parse(raw);
    // A bare JSON array is valid JSON but has no error/message fields: reading
    // `.error`/`.message` on it would produce "undefined". Only plain objects
    // carry a provider error envelope, so arrays fall through to the raw text.
    if (json !== null && json !== undefined && typeof json === "object" && !Array.isArray(json)) {
      const errObj = typeof json.error === "object" && json.error !== null ? json.error : null;
      const msg = errObj?.message || json.message || (typeof json.error === "string" ? json.error : null) || raw;
      const code = errObj?.code || json.code || null;
      return String(code ? `${msg} (${code})` : msg).replace(/\s+/g, " ").slice(0, 500);
    }
  } catch {
    /* not JSON — fall through to raw */
  }
  return raw.replace(/\s+/g, " ").slice(0, 500);
}

// Retries transient failures (network drops, timeouts, rate limits, 5xx) up to
// `retries` times with exponential backoff. Non-retryable HTTP errors (bad
// request, auth, not found, billing quota exhausted, etc.) are returned as-is.
async function fetchWithRetry(url, options, { retries = DEFAULT_RETRIES, providerName = "Request", onRetry } = {}) {
  const maxAttempts = normalizeRetries(retries);
  let lastError;

  for (let attempt = 0; attempt <= maxAttempts; attempt += 1) {
    let waitMs = 0;
    try {
      const response = await fetch(url, options);
      if (response.ok || !RETRYABLE_STATUS_CODES.has(response.status)) {
        return response;
      }

      // Clone body for inspection — 429 insufficient_quota must NOT be retried
      // (retrying just burns attempts and shows "Retrying 6/10…").
      let bodyText = "";
      try {
        bodyText = await response.clone().text();
      } catch {
        /* */
      }
      waitMs = retryAfterDelay(response);
      if (response.status === 429 && isNonRetryableQuotaBody(bodyText)) {
        return response;
      }
      // Cyber-flag (Trusted Access for Cyber): content-based, same on every key —
      // surface the flag in the chat immediately, never retry it.
      if (isNonRetryableCyberBody(bodyText)) {
        return response;
      }

      const bodySummary = summarizeBody(bodyText);
      lastError = new Error(
        bodySummary
          ? `${providerName} request failed: ${response.status} ${bodySummary}`
          : `${providerName} request failed: ${response.status}`
      );

      // Release the still-unread body of the response we are abandoning, so its
      // socket returns to the pool instead of lingering until GC.
      try {
        await response.body?.cancel?.();
      } catch {
        /* already consumed or locked */
      }
    } catch (error) {
      // An intentional abort (user clicked "Stop") must never be retried — retrying would
      // just re-throw the same AbortError after a backoff delay, up to `retries` times,
      // making the stop button take seconds/minutes to actually take effect.
      if (error?.name === "AbortError" || options?.signal?.aborted) {
        throw error;
      }
      lastError = error;
    }

    if (attempt < maxAttempts) {
      // A failing progress callback (UI torn down mid-request) must not kill the
      // retry loop, so its errors are ignored on purpose.
      try {
        onRetry?.({ attempt: attempt + 1, retries: maxAttempts, error: lastError });
      } catch {
        /* */
      }
      await sleep(Math.max(backoffDelay(attempt), waitMs), options?.signal);
    }
  }

  throw lastError || new Error(`${providerName} request failed`);
}

/**
 * Canonical internal roles understood by every adapter. Wire-specific names
 * ("model", "developer", "human", "ai") are folded onto them so a provider
 * payload fed back in is not silently treated as a user turn.
 */
const ROLE_ALIASES = new Map([
  ["system", "system"],
  ["developer", "system"],
  ["instructions", "system"],
  ["user", "user"],
  ["human", "user"],
  ["assistant", "assistant"],
  ["ai", "assistant"],
  ["model", "assistant"],
  ["bot", "assistant"],
  ["tool", "tool"],
  ["function", "tool"],
  ["tool_result", "tool"],
]);

function normalizeRole(role, fallback = "user") {
  if (typeof role !== "string") return fallback;
  // Some clients send "Assistant"/" ASSISTANT " — trim + lowercase first so the
  // alias table lookup still matches instead of falling back to "user".
  const key = role.trim().toLowerCase();
  if (!key) return fallback;
  return ROLE_ALIASES.get(key) ?? fallback;
}

function safeJsonParse(text) {
  try {
    // JSON.parse(null/"") throws on null; coerce first so a missing body is a
    // clean null instead of an exception path.
    if (text === undefined || text === null) return null;
    const parsed = JSON.parse(String(text));
    // JSON.parse("null") succeeds but yields no usable event.
    return parsed === null || parsed === undefined ? null : parsed;
  } catch {
    return null;
  }
}

/**
 * Safe read of the text inside a single OpenAI/Gemini content part. Missing or
 * malformed parts (null, "" , numbers, objects without text) yield "" instead
 * of throwing on `part.text` / `part.image_url` access.
 */
function partText(part) {
  if (typeof part === "string") return part;
  if (!part || typeof part !== "object") return "";
  // Intentional empty string must not mask the next shape: ?? only skips
  // null/undefined, so {text:"", output_text:"hi"} keeps "hi".
  const text = part.text ?? part.input_text ?? part.output_text;
  // Number/bool text (some proxies send {text: 0}) is coerced, so a falsy 0
  // value is not silently dropped from the conversation.
  if (typeof text === "string" || typeof text === "number" || typeof text === "boolean") {
    return String(text);
  }
  return "";
}

/**
 * Extract the image url held by a part, tolerating the different provider
 * shapes (`image_url` object or string, `url`, inline data). Never throws.
 */
function partImageUrl(part) {
  if (typeof part === "string") return /^(https?:\/\/|data:image\/)/i.test(part) ? part.trim() : "";
  if (!part || typeof part !== "object") return "";
  const direct = part.image_url;
  const fromObject = direct && typeof direct === "object" ? direct.url : direct;
  const rawUrl = fromObject || part.url || part.source?.url || "";
  // Non-string values (numbers, objects) must not render as "[object Object]" in src.
  const url = typeof rawUrl === "string" ? rawUrl : "";
  if (url.trim()) return url.trim();
  const inline = part.inlineData || part.inline_data || part.source;
  const data = inline?.data;
  if (typeof data === "string" && data) {
    const mimeRaw = inline.mimeType || inline.mime_type || inline.media_type;
    // A missing/blank mime would render `data:;base64,…` which browsers reject.
    const mime = typeof mimeRaw === "string" && mimeRaw.trim() ? mimeRaw.trim() : "image/png";
    return `data:${mime};base64,${data}`;
  }
  return "";
}

function parseJsonOrSse(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return [];

  // An SSE stream may open with `event:`/`id:`/`retry:` lines before the first
  // `data:` line, so detect SSE by the presence of any SSE field, not only a
  // leading "data:" — otherwise the whole stream is treated as one JSON blob
  // and discarded.
  const isSse = /(^|\r?\n)(?:data|event|id|retry):/.test(trimmed);
  if (!isSse) {
    const value = safeJsonParse(trimmed);
    return value === null ? [] : [value];
  }

  const events = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const entry = line.trim();
    if (!entry.startsWith("data:")) continue;
    const payload = entry.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    const value = safeJsonParse(payload);
    if (value !== null) events.push(value);
  }
  return events;
}

module.exports = {
  readResponseText,
  readResponseEvents,
  createEventStreamParser,
  parseJsonOrSse,
  fetchWithRetry,
  normalizeRole,
  safeJsonParse,
  partText,
  partImageUrl,
};
