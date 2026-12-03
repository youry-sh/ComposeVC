/**
 * Single source of truth helpers: resolve + validate model ids for proxy routes.
 * Prevents shipping invalid upstream model ids (Kiro "Invalid model…") and
 * endless multi-account retries with the same dead id.
 */

const {
  getProvider,
  parseTaggedModel,
  taggedModelId,
  resolveProviderIdFromTag,
} = require("./providers/registry.cjs");

/**
 * Strip ONLY known ComposeVC provider tags (orcarouter/, xai/, openai/, …).
 * Keep vendor paths like deepseek/deepseek-v4-flash-free — OrcaRouter needs the org/ prefix.
 */
function bareModelId(model) {
  let s = String(model || "").trim();
  if (!s) return "";
  // Peel leading provider tags only (may be nested: oracle/orcarouter/deepseek/…)
  while (s.includes("/")) {
    const idx = s.indexOf("/");
    const prefix = s.slice(0, idx).toLowerCase();
    if (!resolveProviderIdFromTag(prefix)) break;
    s = s.slice(idx + 1);
  }
  return s;
}

function normalizeModelKey(id) {
  return String(id || "")
    .trim()
    .toLowerCase()
    .replace(/\[1m\]/gi, "");
}

/** Null-safe id of one model row (plain id string, {id}, {bareId} or a number). */
function modelRowId(row) {
  if (row == null) return "";
  if (typeof row !== "object") return String(row).trim();
  return String(row.bareId || row.id || "").trim();
}

/** Accept an array, a Set, a single row or a single id — never walk a string char by char. */
function modelRows(input) {
  if (Array.isArray(input)) return input;
  if (input == null) return [];
  if (typeof input === "object") {
    if (typeof input[Symbol.iterator] === "function") {
      try {
        return [...input];
      } catch {
        return [];
      }
    }
    return [input];
  }
  return [input];
}

/**
 * Strip only the route tag of THIS provider. `deepseek/deepseek-v4-flash-free` is
 * both a provider tag and an org namespace, so provider-blind peeling eats the
 * prefix OrcaRouter needs — resolveAllowedModel tries this narrower form first.
 */
function stripOwnProviderTag(providerId, model) {
  const own = String(providerId || "").toLowerCase();
  if (!own) return "";
  let s = String(model || "").trim();
  let peeled = 0;
  while (s.includes("/")) {
    const idx = s.indexOf("/");
    const pid = resolveProviderIdFromTag(s.slice(0, idx).toLowerCase());
    if (!pid || String(pid).toLowerCase() !== own) break;
    s = s.slice(idx + 1);
    peeled += 1;
    if (peeled >= 3) break;
  }
  return peeled ? s.trim() : "";
}

/**
 * Providers whose upstream ids carry their own org/ prefix (Cline, Puter):
 * only the provider's own route tag may be peeled, everything else is upstream.
 */
function ownRouteTagRe(providerId) {
  if (providerId === "qauth") return /^(?:(?:qauth|cline)\/)+/i;
  if (providerId === "puter") return /^(?:(?:puter|puterai)\/)+/i;
  return null;
}

/** Messages that mean the model id itself is wrong (not auth/quota). */
function isInvalidModelMessage(message) {
  const m = String(message || "").toLowerCase();
  return (
    /invalid model/.test(m) ||
    /select a different model to continue/.test(m) ||
    /model is not (supported|available|allowed|valid)/.test(m) ||
    /unsupported model/.test(m) ||
    /unknown model id/.test(m) ||
    // OpenAI/xAI error code and its 404 phrasing ("The model `x` does not exist …")
    /model_not_found/.test(m) ||
    /no such model/.test(m) ||
    /model[^\n]{0,80}(does not exist|doesn't exist|not found)/.test(m)
  );
}

/**
 * Build a Set of bare model ids known for a provider (catalog + optional live/manual lists).
 * Accepts an array/Set of rows, a single row or a single id; rows may be id strings.
 * @param {Array<{id?: string, bareId?: string}>|Set|string} [extraModels]
 */
function allowlistFromModels(extraModels) {
  const set = new Set();
  for (const row of modelRows(extraModels)) {
    const id = modelRowId(row);
    if (!id) continue;
    const bare = bareModelId(id);
    if (bare) set.add(normalizeModelKey(bare));
    set.add(normalizeModelKey(id));
  }
  return set;
}

/**
 * Prefer live/catalog order: preferred list → first chat model as safe fallback.
 * @param {Array} models
 * @param {string|null} preferredBare
 * @param {string[]} [preferredList] ordered preference (e.g. Kiro haiku before sonnet-5)
 */
function pickFallbackModel(models, preferredBare, preferredList = []) {
  // Normalize every row once: the old code re-derived the id/key for each find().
  const rows = modelRows(models)
    .map((m) => {
      const bare = bareModelId(modelRowId(m));
      return {
        bare,
        key: normalizeModelKey(bare),
        kind: m && typeof m === "object" ? m.kind || "" : "",
      };
    })
    .filter((r) => r.key);
  if (!rows.length) return null;
  const allowKeys = new Set(rows.map((r) => r.key));
  const pref = normalizeModelKey(preferredBare);
  if (pref && allowKeys.has(pref)) {
    const hit = rows.find((r) => r.key === pref);
    if (hit) return hit.bare;
  }
  for (const p of preferredList || []) {
    const k = normalizeModelKey(p);
    if (!k || !allowKeys.has(k)) continue;
    const hit = rows.find((r) => r.key === k);
    if (hit) return hit.bare;
  }
  // Prefer sonnet/haiku/gpt style chat models over embeddings
  const chat = rows.find((r) => {
    if (r.kind && r.kind !== "chat") return false;
    return !/embed|tts|whisper|moderation|dall-e|image/i.test(r.bare);
  });
  if (chat) return chat.bare;
  return rows[0] ? rows[0].bare : null;
}

function preferredListForProvider(providerId) {
  if (providerId === "kiro") {
    try {
      const { PREFERRED_DEFAULTS } = require("./oauth/kiroCreds.cjs");
      return Array.isArray(PREFERRED_DEFAULTS) ? PREFERRED_DEFAULTS : [];
    } catch {
      return ["claude-haiku-4.5", "claude-sonnet-4.5"];
    }
  }
  // ChatGPT Codex / OpenAI coding models — never prefer chatgpt-4o-latest
  if (providerId === "openai") {
    return [
      "gpt-5.1-codex",
      "gpt-5-codex",
      "codex-mini-latest",
      "gpt-5.6",
      "gpt-5.4",
      "gpt-5",
      "gpt-5-mini",
    ];
  }
  if (providerId === "claude-code") {
    // Sonnet is Claude Code's recommended daily coding model. Keep plan-gated
    // Fable/Opus selectable without making them an automatic fallback.
    return [
      "claude-sonnet-5",
      "claude-opus-5",
      "claude-sonnet-4-6",
      "claude-opus-4-8",
      "claude-haiku-4-5",
    ];
  }
  return [];
}

/**
 * If bare id is not in allowlist, return a safe fallback from the same list.
 * Empty allowlist → no opinion (caller may still send).
 */
function resolveAllowedModel(providerId, requestedModel, models) {
  const rows = modelRows(models);
  const requested = String(requestedModel || "").trim();
  const ownTagRe = ownRouteTagRe(providerId);
  const bare = ownTagRe ? requested.replace(ownTagRe, "") : bareModelId(requested);
  const allow = ownTagRe
    ? new Set(
        rows
          .map((m) => normalizeModelKey(String(modelRowId(m)).replace(ownTagRe, "")))
          .filter(Boolean)
      )
    : allowlistFromModels(rows);
  if (!allow.size) {
    return {
      ok: true,
      bare,
      tagged: taggedModelId(providerId, bare),
      substituted: false,
      reason: "no_allowlist",
    };
  }
  // Let the requested id itself (minus this provider's own route tag) win when the
  // allowlist knows it: `orcarouter/deepseek/deepseek-v4…` keeps its org prefix,
  // which provider-blind peeling would mistake for a "deepseek" provider tag.
  const ownBare = ownTagRe ? "" : stripOwnProviderTag(providerId, requested);
  if (ownBare && ownBare !== bare && allow.has(normalizeModelKey(ownBare))) {
    return {
      ok: true,
      bare: ownBare,
      tagged: taggedModelId(providerId, ownBare),
      substituted: false,
      reason: null,
    };
  }
  if (allow.has(normalizeModelKey(bare))) {
    return {
      ok: true,
      bare,
      tagged: taggedModelId(providerId, bare),
      substituted: false,
      reason: null,
    };
  }
  // Alias tweaks: claude-sonnet-4-5 ↔ claude-sonnet-4.5
  const aliasKeys = [...new Set([bare, ownBare].filter(Boolean))];
  for (const candidate of aliasKeys) {
    const dotted = candidate.replace(/(\d)-(\d)/g, "$1.$2");
    const dashed = candidate.replace(/(\d)\.(\d)/g, "$1-$2");
    for (const alt of [dotted, dashed]) {
      if (alt && alt !== bare && allow.has(normalizeModelKey(alt))) {
        return {
          ok: true,
          bare: alt,
          tagged: taggedModelId(providerId, alt),
          substituted: true,
          reason: "alias_normalize",
          from: bare,
        };
      }
    }
  }
  const prefs = preferredListForProvider(providerId);
  const fb = ownTagRe
    ? String(modelRowId(models?.[0])).replace(ownTagRe, "")
    : pickFallbackModel(models, null, prefs);
  if (fb) {
    return {
      ok: true,
      bare: fb,
      tagged: taggedModelId(providerId, fb),
      substituted: true,
      reason: "fallback_allowlist",
      from: bare,
      available: [...allow].slice(0, 24),
    };
  }
  return {
    ok: false,
    bare,
    tagged: taggedModelId(providerId, bare),
    substituted: false,
    reason: "empty_allowlist_after_miss",
    available: [],
  };
}

/**
 * Hardcoded defaults are last-resort only. Prefer first id from live/cached allowlist.
 * Never invent plan-gated ids (e.g. claude-sonnet-5) as default when safer ones exist.
 */
function providerDefaultBare(providerId, models) {
  const p = getProvider(providerId);
  const list = Array.isArray(models) ? models : [];
  if (list.length) {
    const prefs = preferredListForProvider(providerId);
    const fromList = pickFallbackModel(list, null, prefs);
    if (fromList) return fromList;
  }
  if (providerId === "kiro") {
    const prefs = preferredListForProvider("kiro");
    return prefs[0] || "claude-haiku-4.5";
  }
  if (providerId === "claude-code") return "claude-sonnet-5";
  if (providerId === "gemini-cli") return "gemini-2.5-flash";
  if (providerId === "grok") return "grok-4.5";
  if (providerId === "antigravity") return "gemini-2.5-flash";
  if (providerId === "openai") {
    const prefs = preferredListForProvider("openai");
    return prefs[0] || "gpt-5.1-codex";
  }
  return p?.defaultModel || null;
}

/**
 * Resolve model for a provider using allowlist (catalog/live/account cache).
 * Central entry used by pipeline preflight + recovery.
 */
function resolveModelForProvider(providerId, requestedModel, models) {
  const rows = Array.isArray(models) ? models : [];
  const resolved = resolveAllowedModel(providerId, requestedModel, rows);
  if (resolved.ok && resolved.bare) return resolved;
  const def = providerDefaultBare(providerId, rows);
  if (def) {
    return {
      ok: true,
      bare: def,
      tagged: taggedModelId(providerId, def),
      substituted: true,
      reason: "provider_default",
      from: bareModelId(requestedModel),
      available: [...allowlistFromModels(rows)].slice(0, 24),
    };
  }
  return resolved;
}

module.exports = {
  bareModelId,
  normalizeModelKey,
  isInvalidModelMessage,
  allowlistFromModels,
  pickFallbackModel,
  resolveAllowedModel,
  resolveModelForProvider,
  providerDefaultBare,
  preferredListForProvider,
};
