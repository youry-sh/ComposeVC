const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 180000;
const MAX_BODY_CHARS = 500000;
const MAX_TEXT_CHARS = 200000;

function isPlainObject(v) {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

function buildUrl(url, query) {
  const base = String(url || "").trim();
  if (!base) throw new Error("http requires url");
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    throw new Error(`Invalid URL: ${base}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  if (query == null) return parsed.toString();
  if (typeof query === "string" && query.trim()) {
    const q = query.trim().replace(/^\?/, "");
    parsed.search = parsed.search ? `${parsed.search}&${q}` : `?${q}`;
    return parsed.toString();
  }
  if (isPlainObject(query)) {
    for (const [k, v] of Object.entries(query)) {
      if (v == null) continue;
      if (Array.isArray(v)) {
        for (const item of v) parsed.searchParams.append(k, String(item));
      } else {
        parsed.searchParams.set(k, String(v));
      }
    }
  }
  return parsed.toString();
}

function normalizeHeaders(raw) {
  const out = {};
  if (!raw) return out;
  if (isPlainObject(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const name = String(k || "").trim();
      if (!name || v == null) continue;
      out[name] = String(v);
    }
    return out;
  }
  return out;
}

function encodeBody(input, headers) {
  const safeHeaders = isPlainObject(headers) ? headers : {};
  if (input == null) return { body: undefined, headers: safeHeaders };
  if (Buffer.isBuffer(input)) return { body: input, headers: safeHeaders };
  if (typeof input === "string") return { body: input, headers: safeHeaders };
  if (isPlainObject(input) || Array.isArray(input)) {
    const next = { ...safeHeaders };
    if (!Object.keys(next).some((k) => k.toLowerCase() === "content-type")) {
      next["Content-Type"] = "application/json; charset=utf-8";
    }
    return { body: JSON.stringify(input), headers: next };
  }
  return { body: String(input), headers: safeHeaders };
}

function headersToObject(headers) {
  const out = {};
  if (!headers || (typeof headers !== "object" && typeof headers.forEach !== "function" && typeof headers.getSetCookie !== "function")) return out;
  // Case-insensitive lookup: fetch implementations differ on key casing
  // ("Content-Type" vs "content-type"), so normalise once and keep one shape.
  if (typeof headers.forEach === "function") {
    headers.forEach((value, key) => {
      const name = String(key).toLowerCase();
      if (name === "set-cookie" && out[name] != null) {
        out[name] = [...(Array.isArray(out[name]) ? out[name] : [out[name]]), value];
        return;
      }
      out[name] = value;
    });
  }
  if (typeof headers.getSetCookie === "function") {
    try {
      const cookies = headers.getSetCookie();
      if (Array.isArray(cookies) && cookies.length) out["set-cookie"] = cookies.slice();
    } catch {
      /* ignore implementations without getSetCookie support */
    }
  }
  return out;
}

/**
 * Reads a response body with a hard character cap so a multi-gigabyte page or a
 * server that never closes the stream cannot exhaust memory. The bytes read are
 * bounded, the stream is cancelled as soon as the cap is reached, and the
 * request timeout timer stays alive for the whole read.
 */
async function readBodyLimited(response, maxChars = MAX_BODY_CHARS) {
  const safeMax = Number(maxChars);
  const limit = Math.max(1, Math.floor(Number.isFinite(safeMax) && safeMax > 0 ? safeMax : MAX_BODY_CHARS));
  if (!response || !response.body || typeof response.body.getReader !== "function") {
    return { text: "", totalChars: 0, exhausted: false };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let text = "";
  let totalChars = 0;
  let exhausted = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        exhausted = true;
        break;
      }
      if (!value || !value.byteLength) continue;
      const chunk = decoder.decode(value, { stream: true });
      totalChars += chunk.length;
      if (text.length < limit) text += chunk.slice(0, limit - text.length);
      if (totalChars >= limit) break;
    }
    const tail = decoder.decode();
    if (tail) {
      totalChars += tail.length;
      if (text.length < limit) text += tail.slice(0, limit - text.length);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
  }
  return { text: text.slice(0, limit), totalChars, exhausted };
}

function tryParseJson(text) {
  if (text == null) return undefined;
  const s = String(text).trim();
  if (!s) return undefined;
  if (!(s.startsWith("{") || s.startsWith("["))) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

function truncateText(text, max = MAX_TEXT_CHARS) {
  const s = text == null ? "" : String(text);
  const cap = Number.isFinite(Number(max)) && Number(max) > 0 ? Math.floor(Number(max)) : MAX_TEXT_CHARS;
  if (s.length <= cap) return { text: s, truncated: false };
  return { text: s.slice(0, cap), truncated: true };
}

async function httpRequest(raw = {}) {
  const method = String(raw.method || raw.verb || "GET")
    .trim()
    .toUpperCase() || "GET";
  const url = buildUrl(raw.url || raw.uri || raw.endpoint, raw.query != null ? raw.query : raw.params);
  let headers = normalizeHeaders(raw.headers || raw.header);

  let bodySource = raw.body;
  if (bodySource == null && raw.json != null) bodySource = raw.json;
  if (bodySource == null && raw.data != null) bodySource = raw.data;
  if (bodySource == null && raw.form != null && isPlainObject(raw.form)) {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(raw.form)) {
      if (v == null) continue;
      form.set(k, String(v));
    }
    bodySource = form.toString();
    if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
      headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8";
    }
  }

  const encoded = encodeBody(bodySource, headers);
  headers = encoded.headers;
  // An empty string body on a non-GET request would be sent as a zero-length
  // payload; drop it so the request stays a plain bodiless call.
  const encodedBody = encoded.body;
  const body = typeof encodedBody === "string" && !encodedBody.length ? undefined : encodedBody;

  const timeoutRaw = raw.timeout_ms ?? raw.timeoutMs ?? raw.timeout;
  // Number(null) === 0 and Number("") === 0: only convert values that were
  // actually passed, otherwise an explicit empty value falls back below anyway.
  const timeoutNum = timeoutRaw == null || timeoutRaw === "" ? NaN : Number(timeoutRaw);
  const timeoutMs = Number.isFinite(timeoutNum) && timeoutNum > 0
    ? Math.min(MAX_TIMEOUT_MS, Math.max(1000, Math.floor(timeoutNum)))
    : DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const isAbort = (err) => {
    const name = err && err.name ? String(err.name) : "";
    const msg = err instanceof Error ? err.message : String(err);
    return name === "AbortError" || controller.signal.aborted || /aborted|AbortError/i.test(msg);
  };
  const timeoutError = () => new Error(`HTTP timeout after ${timeoutMs}ms: ${method} ${url}`);

  // The timeout must cover the body read too: previously the timer was cleared
  // as soon as the headers arrived, so a stream that stalled mid-body hung the
  // request forever.
  try {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : body,
        signal: controller.signal,
        redirect: raw.redirect === "manual" ? "manual" : "follow",
      });
    } catch (err) {
      if (isAbort(err)) throw timeoutError();
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`HTTP request failed: ${method} ${url} — ${msg}`);
    }

    const headerObj = headersToObject(response.headers);
    const contentType = headerObj["content-type"] || "";

    // `Number(raw.max_chars) || MAX_TEXT_CHARS` turned an explicit 0 (and any
    // non-numeric value) into the default instead of a validated limit.
    const requestedMax = Number(raw.max_chars != null ? raw.max_chars : raw.maxChars);
    const maxTextChars =
      Number.isFinite(requestedMax) && requestedMax > 0
        ? Math.min(Math.floor(requestedMax), MAX_BODY_CHARS)
        : MAX_TEXT_CHARS;

    let bodyRead;
    try {
      bodyRead = await readBodyLimited(response, MAX_BODY_CHARS);
    } catch (err) {
      if (isAbort(err)) throw timeoutError();
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`HTTP body read failed: ${method} ${url} — ${msg}`);
    }

    const clipped = truncateText(bodyRead.text, maxTextChars);
    const wantJson =
      raw.parse === "json" ||
      raw.json === true ||
      /application\/json|text\/json|\+json/i.test(contentType) ||
      raw.as === "json";
    let json;
    if (wantJson || raw.parse !== "text") {
      json = tryParseJson(clipped.text);
    }

    const ok =
      raw.ok_status != null
        ? Number(response.status) === Number(raw.ok_status)
        : response.status >= 200 && response.status < 300;

    const result = {
      ok,
      status: response.status,
      statusText: response.statusText || "",
      url: response.url || url,
      requestUrl: url,
      method,
      headers: headerObj,
      contentType,
      text: clipped.text,
      truncated: clipped.truncated || bodyRead.totalChars > maxTextChars,
      length: bodyRead.totalChars,
      json: json !== undefined ? json : null,
    };

    if (raw.throw_http === true && !ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText || ""}: ${method} ${url}`.trim());
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  httpRequest,
  buildUrl,
  tryParseJson,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
};
