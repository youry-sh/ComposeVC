/**
 * Puter auth/token helpers.
 *
 * Puter gives every account a long-lived auth token (dashboard → Account → Create token).
 * The same token authenticates the OpenAI-compatible endpoint, /whoami and /metering/usage,
 * so accounts need no refresh dance.
 */

const API_ORIGIN = "https://api.puter.com";
const GUI_ORIGIN = "https://puter.com";
const DASHBOARD_URL = "https://puter.com/dashboard#account";
const DRIVER_URL = `${API_ORIGIN}/drivers/call`;
const MODELS_ENDPOINT = `${API_ORIGIN}/puterai/chat/models/details`;
const REQUEST_TIMEOUT_MS = 30000;

function text(value) {
  if (value === null || value === undefined) return null;
  const result = String(value).trim();
  return result || null;
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Accept a raw token, "Bearer <token>", a quoted token or a small JSON blob. */
function normalizeToken(value) {
  let raw = text(value);
  if (!raw) throw new Error("Puter auth token missing");
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw);
      raw =
        text(parsed?.token) ||
        text(parsed?.authToken) ||
        text(parsed?.access_token) ||
        text(parsed?.accessToken) ||
        raw;
    } catch {
      /* keep raw */
    }
  }
  raw = raw.replace(/^authorization:\s*/i, "").replace(/^bearer\s+/i, "").replace(/^["']|["']$/g, "");
  if (!raw) throw new Error("Puter auth token missing");
  return raw;
}

async function requestJson(label, url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
    signal: init.signal || AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const raw = await response.text().catch(() => "");
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { raw };
  }
  if (!response.ok) {
    const detail = data?.error?.message || data?.message || data?.error || raw.slice(0, 200);
    const error = new Error(`Puter ${label} failed (${response.status}): ${detail}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function fetchWhoami(token) {
  const data = await requestJson("whoami", `${API_ORIGIN}/whoami`, token);
  const subscription = data.subscription && typeof data.subscription === "object" ? data.subscription : {};
  return {
    uuid: text(data.uuid),
    username: text(data.username),
    email: text(data.email),
    isTemp: Boolean(data.is_temp),
    appName: text(data.app_name),
    plan: text(subscription?.offering?.name) || text(subscription?.plan) || null,
    raw: data,
  };
}

/** Public catalogue: id / name / provider / modalities. Cached — it is ~650 KB. */
let modelsCache = null;
const MODELS_CACHE_MS = 10 * 60 * 1000;

async function fetchModels(token, { force = false } = {}) {
  if (!force && modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_MS) {
    return modelsCache.models;
  }
  const data = await requestJson("models", MODELS_ENDPOINT, token);
  const list = Array.isArray(data.models) ? data.models : [];
  const models = [];
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const id = text(row.id);
    if (!id) continue;
    const output = Array.isArray(row.modalities?.output) ? row.modalities.output : [];
    models.push({
      id,
      object: "model",
      created: row.release_date ? Date.parse(String(row.release_date)) || null : null,
      owned_by: text(row.provider) || "puter",
      kind: output.length && !output.includes("text") ? "image" : "chat",
      name: text(row.name) || id,
    });
  }
  modelsCache = { at: Date.now(), models };
  return models;
}

async function buildAccountPayload(token, extra = {}) {
  const accessToken = normalizeToken(token);

  let who = null;
  try {
    who = await fetchWhoami(accessToken);
  } catch (error) {
    if (error?.status === 401 || error?.status === 403) {
      throw new Error("Puter rejected this token — sign in again");
    }
    /* whoami is informational; a network hiccup should not block the sign-in */
  }

  // App-scoped tokens (puter.js popups) authenticate but cannot use the
  // OpenAI-compatible endpoint or the metering API.
  if (who?.appName) {
    throw new Error(
      `Puter token belongs to app "${who.appName}" (app tokens cannot call AI). ` +
        "Sign in through the Puter window or create an API token at puter.com/dashboard#account."
    );
  }

  let usage = null;
  let usageError = null;
  try {
    const puterUsage = require("./puterUsage.cjs");
    usage = await puterUsage.fetchPuterUsage(accessToken);
  } catch (error) {
    usageError = error?.message || String(error);
  }

  const email = who?.email || null;
  const name = who?.username || email || "Puter";
  return {
    providerId: "puter",
    authType: "oauth",
    name,
    email,
    accessToken,
    refreshToken: null,
    idToken: null,
    expiresAt: null,
    apiKey: "",
    baseUrl: DRIVER_URL,
    defaultModel: text(extra.defaultModel) || null,
    enabled: true,
    usage,
    usageError,
    usageUpdatedAt: usage || usageError ? Date.now() : null,
    createdAt: Date.now(),
    userId: who?.uuid || null,
    planType: who?.plan || null,
    providerMeta: {
      source: extra.source || "puter_token_import",
      username: who?.username || null,
      isTempAccount: who ? who.isTemp : null,
    },
  };
}

async function buildPayloadFromToken(value, extra = {}) {
  return buildAccountPayload(value, { ...extra, source: extra.source || "puter_token_import" });
}

module.exports = {
  API_ORIGIN,
  GUI_ORIGIN,
  DASHBOARD_URL,
  DRIVER_URL,
  MODELS_ENDPOINT,
  normalizeToken,
  number,
  fetchWhoami,
  fetchModels,
  buildAccountPayload,
  buildPayloadFromToken,
};
