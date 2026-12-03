/**
 * Validate inbound proxy API keys (must start with sk-).
 */

function extractBearer(req) {
  const h = (req && req.headers) || {};
  // Duplicate Authorization headers arrive as an array; keep the first value.
  const rawAuth = h.authorization ?? h.Authorization;
  const auth = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (typeof auth === "string") {
    // Any OWS after the scheme (space, tab) is valid per RFC 7235.
    const match = /^\s*bearer\s+/i.exec(auth);
    if (match) return auth.slice(match[0].length).trim();
  }
  // OpenAI-style alternate headers some clients send
  for (const name of ["x-api-key", "api-key"]) {
    const value = h[name];
    const text = Array.isArray(value) ? value[0] : value;
    if (typeof text === "string" && text.trim()) return text.trim();
  }
  return "";
}

function findKey(store, token) {
  if (!token || typeof token !== "string") return null;
  const t = token.trim();
  if (!t.startsWith("sk-")) return null;
  // A missing/corrupt key list or a null entry must be "no such key", not a
  // TypeError that turns a 401 into a crashed request.
  const keys = store && Array.isArray(store.keys) ? store.keys : [];
  return (
    keys.find((k) => Boolean(k) && typeof k === "object" && k.enabled !== false && k.key === t) || null
  );
}

/** `*flash*` / exact id match; an empty list allows every model. */
function modelAllowed(patterns, model) {
  const list = Array.isArray(patterns) ? patterns : [];
  if (list.length === 0) return true;
  const name = String(model || "").trim();
  if (!name) return true;
  return list.some((p) => {
    const pattern = String(p || "").trim();
    if (!pattern) return false;
    if (!pattern.includes("*")) return name === pattern;
    const rx = new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
    return rx.test(name);
  });
}

/**
 * Daily limits are enforced here; `usage` is today's counters for this key
 * (see usageStats.getKeyDay). Returns null when the request may proceed.
 */
function checkKeyLimits(rec, usage, model) {
  const limits = rec && rec.limits && typeof rec.limits === "object" ? rec.limits : {};
  const dailyRequests = Number(limits.dailyRequests) || 0;
  const dailyTokens = Number(limits.dailyTokens) || 0;
  if (dailyRequests > 0 && Number(usage && usage.requests) >= dailyRequests) {
    return { message: `Daily request limit reached for this API key (${dailyRequests}/day)`, type: "rate_limit_error" };
  }
  if (dailyTokens > 0 && Number(usage && usage.totalTokens) >= dailyTokens) {
    return { message: `Daily token limit reached for this API key (${dailyTokens}/day)`, type: "rate_limit_error" };
  }
  if (!modelAllowed(limits.allowedModels, model)) {
    return { message: `Model not allowed for this API key: ${model}`, type: "invalid_request_error" };
  }
  return null;
}

function assertAuthorized(store, req, opts) {
  const token = extractBearer(req);
  if (!token) {
    return { ok: false, status: 401, error: { message: "Missing API key. Use Authorization: Bearer sk-...", type: "auth_error" } };
  }
  if (!token.startsWith("sk-")) {
    return { ok: false, status: 401, error: { message: "API key must start with sk-", type: "auth_error" } };
  }
  const rec = findKey(store, token);
  if (!rec) {
    return { ok: false, status: 401, error: { message: "Invalid API key", type: "auth_error" } };
  }
  const limited = checkKeyLimits(rec, opts && opts.usage, opts && opts.model);
  if (limited) {
    return { ok: false, status: 429, error: limited, key: rec };
  }
  return { ok: true, key: rec };
}

module.exports = { extractBearer, findKey, assertAuthorized, checkKeyLimits, modelAllowed };
