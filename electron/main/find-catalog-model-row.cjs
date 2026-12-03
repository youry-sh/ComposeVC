const { DEFAULT_MAX_CONTEXT_TOKENS } = require("./app-root-path.cjs");
const { modelIdCandidates, modelCatalogProviderKeys, extractModelLimits, normalizeContextLimit, MODEL_LIMIT_CACHE, MODEL_LIMIT_CACHE_TTL, modelCatalogUrl } = require("./normalize-ai-runtime-config.cjs");

// models.dev cache lives where it is mutated (this module), not in part-05.
let MODELS_DEV_CACHE = null;
let MODELS_DEV_CACHE_AT = 0;
let MODELS_DEV_LOADING = null;


function findCatalogModelRow(rows, model) {
  const list = Array.isArray(rows) ? rows : [];
  const candidates = modelIdCandidates(model).map((value) => value.toLowerCase());
  for (const candidate of candidates) {
    const exact = list.find((item) => String(item?.id || item?.name || item?.model || "").toLowerCase() === candidate);
    if (exact) return exact;
  }
  for (const candidate of candidates) {
    const suffix = list.find((item) => {
      const id = String(item?.id || item?.name || item?.model || "").toLowerCase();
      return id.endsWith(`/${candidate}`) || candidate.endsWith(`/${id}`);
    });
    if (suffix) return suffix;
  }
  return null;
}


async function loadModelsDevCatalog() {
  if (MODELS_DEV_CACHE && Date.now() - MODELS_DEV_CACHE_AT <= 60 * 60 * 1000) return MODELS_DEV_CACHE;
  if (!MODELS_DEV_LOADING) {
    MODELS_DEV_LOADING = fetch("https://models.dev/api.json", {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(3500),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((catalog) => {
        if (catalog && typeof catalog === "object") {
          MODELS_DEV_CACHE = catalog;
          MODELS_DEV_CACHE_AT = Date.now();
        }
        return MODELS_DEV_CACHE;
      })
      .catch(() => MODELS_DEV_CACHE)
      .finally(() => {
        MODELS_DEV_LOADING = null;
      });
  }
  return MODELS_DEV_LOADING;
}


async function modelsDevLimits(provider, model) {
  try {
    const catalog = (await loadModelsDevCatalog()) || {};
    const candidates = modelIdCandidates(model);
    const providerKeys = modelCatalogProviderKeys(provider, model);
    const findLimits = (rows) => {
      if (!rows || typeof rows !== "object") return { context: null, output: null };
      for (const candidate of candidates) {
        const key = Object.keys(rows).find((value) => value.toLowerCase() === candidate.toLowerCase());
        const limits = extractModelLimits(key ? rows[key] : null);
        if (limits.context || limits.output) return limits;
      }
      return { context: null, output: null };
    };
    for (const key of providerKeys) {
      const limits = findLimits(catalog[key]?.models);
      if (limits.context || limits.output) return limits;
    }
    for (const entry of Object.values(catalog)) {
      const limits = findLimits(entry?.models);
      if (limits.context || limits.output) return limits;
    }
  } catch {
    // Public metadata is optional; caller keeps the safe model fallback.
  }
  return { context: null, output: null };
}


async function resolveAutomaticModelLimits(model, provider) {
  const fallback = normalizeContextLimit(model.contextLimit, DEFAULT_MAX_CONTEXT_TOKENS);
  const key = `${provider.id}|${provider.baseUrl}|${model.id}|${model.name || ""}`;
  const cached = MODEL_LIMIT_CACHE.get(key);
  if (cached && Date.now() - cached.at < MODEL_LIMIT_CACHE_TTL) {
    return { context: cached.context || fallback, output: cached.output || null };
  }

  const publicCatalogPromise = modelsDevLimits(provider, model);
  let endpointLimits = { context: null, output: null };
  try {
    const response = await fetch(modelCatalogUrl(provider.baseUrl), {
      headers: { Accept: "application/json", Authorization: `Bearer ${provider.apiKey || ""}` },
      signal: AbortSignal.timeout(2500),
    });
    if (response.ok) {
      const payload = await response.json();
      const rows = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.models)
          ? payload.models
          : Array.isArray(payload)
            ? payload
            : [];
      endpointLimits = extractModelLimits(findCatalogModelRow(rows, model));
    }
  } catch {
    // The local proxy's /models can be unavailable or slow. The public catalog stays independent.
  }

  const publicLimits = await publicCatalogPromise;
  const limits = {
    context: endpointLimits.context || publicLimits.context || null,
    output: endpointLimits.output || publicLimits.output || null,
  };
  MODEL_LIMIT_CACHE.set(key, { ...limits, at: Date.now() });
  return { context: limits.context || fallback, output: limits.output || null };
}
module.exports = { findCatalogModelRow, loadModelsDevCatalog, modelsDevLimits, resolveAutomaticModelLimits };
