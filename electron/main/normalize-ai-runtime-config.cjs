const p01 = require("./app-root-path.cjs");
const p04 = require("./normalize-token-counting-mode.cjs");


function normalizeAiRuntimeConfig(config) {
  // Context is resolved from the selected model/catalog at request time.
  // Keep legacy fields normalized for old config files, but do not use their values.
  const maxContextTokens = p01.DEFAULT_MAX_CONTEXT_TOKENS;
  const autoCompactTokens = p01.DEFAULT_AUTO_COMPACT_TOKENS;
  const cloudflareAccountId =
    typeof config?.cloudflareAccountId === "string" ? config.cloudflareAccountId.trim() : "";
  const cloudflareApiToken =
    typeof config?.cloudflareApiToken === "string" ? config.cloudflareApiToken.trim() : "";
  const inlineHintModelId =
    typeof config?.inlineHintModelId === "string"
      ? config.inlineHintModelId.trim()
      : typeof config?.inline_hint_model_id === "string"
        ? config.inline_hint_model_id.trim()
        : "";
  const visionModelId =
    typeof config?.visionModelId === "string"
      ? config.visionModelId.trim()
      : typeof config?.vision_model_id === "string"
        ? config.vision_model_id.trim()
        : "";
  return {
    agentCompletionNotifications: config?.agentCompletionNotifications !== false,
    maxContextTokens,
    autoCompactTokens,
    cloudflareAccountId,
    cloudflareApiToken,
    inlineHintEnabled: config?.inlineHintEnabled === true,
    inlineHintModelId,
    visionModelId,
  };
}


function normalizeContextLimit(value, fallback = p01.DEFAULT_MAX_CONTEXT_TOKENS) {
  // Model metadata is the runtime source when a provider/catalog supplies it.
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return p04.clampTokenSetting(fallback, p01.DEFAULT_MAX_CONTEXT_TOKENS, {
      min: 8_000,
      max: p01.ABSOLUTE_MAX_CONTEXT_TOKENS,
    });
  }
  return p04.clampTokenSetting(numeric, p01.DEFAULT_MAX_CONTEXT_TOKENS, {
    min: 8_000,
    max: p01.ABSOLUTE_MAX_CONTEXT_TOKENS,
  });
}


const MODEL_LIMIT_CACHE = new Map();

const MODEL_LIMIT_CACHE_TTL = 10 * 60 * 1000;




function modelCatalogUrl(baseUrl) {
  const root = String(baseUrl || "").replace(/\/$/, "").replace(/\/(chat\/completions|responses|messages)$/i, "");
  return root.endsWith("/models") ? root : `${root}${root.endsWith("/v1") ? "" : "/v1"}/models`;
}


function extractModelLimits(row) {
  const limits = row?.limit || row?.limits || row?.capabilities?.limits || {};
  const context =
    row?.context_length ?? row?.context_window ?? row?.contextWindow ?? row?.max_context_length ??
    row?.maxContextLength ?? row?.max_tokens ?? row?.maxTokens ?? row?.input_token_limit ??
    row?.inputTokenLimit ?? row?.input_tokens ?? limits.context ?? limits.input ?? limits.max_tokens;
  const output =
    row?.max_output_tokens ?? row?.maxOutputTokens ?? row?.output_token_limit ?? row?.outputTokenLimit ??
    row?.output_tokens ?? limits.output ?? limits.max_output_tokens;
  const contextNumber = Number(context);
  const outputNumber = Number(output);
  return {
    context: Number.isFinite(contextNumber) && contextNumber > 0 ? contextNumber : null,
    output: Number.isFinite(outputNumber) && outputNumber > 0 ? outputNumber : null,
  };
}


function modelIdCandidates(model) {
  const raw = String(model?.name || model?.id || "").trim();
  if (!raw) return [];
  const candidates = new Set([raw]);
  let bare = raw;
  try {
    const { bareModelId } = require("../proxy/modelValidate.cjs");
    bare = bareModelId(raw) || raw;
  } catch {
    bare = raw;
  }
  candidates.add(bare);
  const parts = bare.split("/").filter(Boolean);
  for (let index = 1; index < parts.length; index += 1) candidates.add(parts.slice(index).join("/"));
  return [...candidates].filter(Boolean);
}


function modelCatalogProviderKeys(provider, model) {
  const names = [provider?.id, provider?.name, String(provider?.baseUrl || "").match(/https?:\/\/([^/]+)/i)?.[1]];
  const modelParts = String(model?.name || "").split("/").filter(Boolean);
  if (modelParts.length > 1) names.push(...modelParts.slice(0, -1));
  return [...new Set(
    names
      .filter(Boolean)
      .flatMap((value) => {
        const raw = String(value).trim();
        const normalized = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        return [raw, raw.toLowerCase(), normalized];
      })
  )];
}
exports.normalizeAiRuntimeConfig = normalizeAiRuntimeConfig;
exports.normalizeContextLimit = normalizeContextLimit;
exports.MODEL_LIMIT_CACHE = MODEL_LIMIT_CACHE;
exports.MODEL_LIMIT_CACHE_TTL = MODEL_LIMIT_CACHE_TTL;
exports.modelCatalogUrl = modelCatalogUrl;
exports.extractModelLimits = extractModelLimits;
exports.modelIdCandidates = modelIdCandidates;
exports.modelCatalogProviderKeys = modelCatalogProviderKeys;
