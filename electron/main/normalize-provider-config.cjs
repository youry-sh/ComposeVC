const { path } = require("./00-requires.cjs");
const p02 = require("./append-crash-log.cjs");
const p03 = require("./default-provider-config.cjs");
const p04 = require("./normalize-token-counting-mode.cjs");
const p05 = require("./normalize-ai-runtime-config.cjs");


function normalizeProviderConfig(config, { keepEmptyNames = false } = {}) {
  if (!config || typeof config !== "object") return p03.defaultProviderConfig;
  const aiRuntime = p05.normalizeAiRuntimeConfig(config.aiRuntime || config.ai_runtime);

  if (Array.isArray(config.providers)) {
    // Every provider is spoken to over the OpenAI wire format (see
    // normalizeProviderType), so none is dropped for its declared type.
    const providers = config.providers
      .filter((provider) => provider && typeof provider === "object" && provider.id)
      .map((provider) => ({
        ...provider,
        type: p03.normalizeProviderType(provider.type),
        baseUrl: provider.baseUrl || provider.base_url || "",
        apiKey: provider.apiKey || provider.api_key || "",
      }));
    const providerIds = new Set(providers.map((provider) => provider.id));
    const models = Array.isArray(config.models)
      ? config.models
          .filter((model) => providerIds.has(model.providerId))
          .map((model) => ({
            ...model,
            // While the user retypes a name the field is briefly empty — keep it as typed.
            name: keepEmptyNames && typeof model.name === "string" ? model.name : model.name || model.id,
            contextLimit: p05.normalizeContextLimit(model.contextLimit || model.context_limit, aiRuntime.maxContextTokens),
          }))
      : [];
    if (providers.length === 0) return p03.defaultProviderConfig;
    const selectedModelId = models.some((model) => model.id === config.selectedModelId)
      ? config.selectedModelId
      : models[0]?.id;
    return {
      providers,
      models,
      selectedModelId,
      tokenCountingMode: p04.normalizeTokenCountingMode(config.tokenCountingMode),
      aiRuntime,
    };
  }

  const providers = [];
  const models = [];
  for (const [providerId, provider] of Object.entries(config.providers || {})) {
    if (!provider || typeof provider !== "object") continue;
    providers.push({
      id: providerId,
      name: provider.name || providerId,
      type: p03.normalizeProviderType(provider.type),
      baseUrl: provider.baseUrl || provider.base_url || "",
      apiKey: provider.apiKey || provider.api_key || "",
    });
    for (const model of provider.models || []) {
      if (!model || typeof model !== "object") continue;
      models.push({
        id: model.id || model.name,
        name: model.id || model.name,
        providerId,
        contextLimit: p05.normalizeContextLimit(
          model.contextLimit || model.context_limit || provider.contextLimit || provider.context_limit,
          aiRuntime.maxContextTokens
        ),
      });
    }
  }

  return {
    providers: providers.length ? providers : p03.defaultProviderConfig.providers,
    models: models.length ? models : p03.defaultProviderConfig.models,
    selectedModelId: config.selectedModelId || config.selected_model_id || models[0]?.id || p03.defaultProviderConfig.selectedModelId,
    tokenCountingMode: p04.normalizeTokenCountingMode(config.tokenCountingMode || config.token_counting_mode),
    aiRuntime,
  };
}


function getLanguage(filePath) {
  const mediaMimeType = p02.getMediaMimeType(filePath);
  if (mediaMimeType?.startsWith("image/")) return "image";
  if (mediaMimeType?.startsWith("audio/")) return "audio";
  const ext = path.extname(filePath).toLowerCase().slice(1);
  const map = {
    js: "javascript",
    jsx: "javascript",
    ts: "typescript",
    tsx: "typescript",
    json: "json",
    html: "html",
    css: "css",
    scss: "scss",
    md: "markdown",
    py: "python",
    rs: "rust",
    go: "go",
    java: "java",
    cpp: "cpp",
    c: "c",
    cs: "csharp",
    php: "php",
    rb: "ruby",
    yaml: "yaml",
    yml: "yaml",
    xml: "xml",
    sql: "sql",
  };
  return map[ext] || "plaintext";
}
exports.normalizeProviderConfig = normalizeProviderConfig;
exports.getLanguage = getLanguage;
