const { visionBridge, modelSupportsImages, getProviderAdapter } = require("./00-requires.cjs");
const p01 = require("./app-root-path.cjs");
const p03 = require("./default-provider-config.cjs");


/**
 * Dedicated vision runner for the `vision` tool. Reuses the user's configured
 * providers/models and the same adapters as chat, but never writes a chat
 * session or registers usage as a typed prompt.
 */
visionBridge.setVisionExecutor(async (request = {}) => {
  const config = await p03.readProviderConfig();
  if (request.kind === "models") {
    return {
      visionModelId: config.aiRuntime?.visionModelId || "",
      selectedModelId: config.selectedModelId || "",
      models: (config.models || []).map((model) => ({
        id: model.id,
        name: model.name || model.id,
        providerId: model.providerId,
        supportsImages: modelSupportsImages(model.name || model.id, "openai"),
      })),
    };
  }
  const candidates = [request.modelId, config.aiRuntime?.visionModelId, request.fallbackModelId, config.selectedModelId]
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);
  let model = null;
  for (const candidate of candidates) {
    model = (config.models || []).find((item) => item.id === candidate || item.name === candidate) || null;
    if (model) break;
  }
  if (!model) throw new Error("Vision model not found in provider config.");
  const supportsImages = modelSupportsImages(model.name || model.id, "openai");
  if (!supportsImages) {
    throw new Error(
      `Модель '${model.name || model.id}' помечена как текстовая и не принимает изображения. ` +
        "Выберите vision-модель (например deepseek-flash) в Settings → Vision или передайте model=..."
    );
  }
  const provider = (config.providers || []).find((item) => item.id === model.providerId);
  if (!provider) throw new Error(`Provider for vision model '${model.name || model.id}' not found.`);
  if (!provider.apiKey) throw new Error(`API key is empty for ${provider.name || provider.id}.`);
  const adapter = getProviderAdapter(provider.type || "openai");
  // Without an explicit effort DeepSeek thinks at "high" and the model's full
  // output ceiling applies — both made a single vision call take minutes.
  const maxOutput = Number(request.maxOutputTokens);
  const visionModel =
    Number.isFinite(maxOutput) && maxOutput > 0
      ? { ...model, outputLimit: Math.min(Number(model.outputLimit) || maxOutput, maxOutput) }
      : model;
  const timeoutMs = Number(request.timeoutMs) > 0 ? Number(request.timeoutMs) : 0;
  const signals = [request.signal, timeoutMs ? AbortSignal.timeout(timeoutMs) : null].filter(Boolean);
  let result;
  try {
    result = await adapter.execute({
      provider,
      model: visionModel,
      messages: Array.isArray(request.messages) ? request.messages : [],
      tools: [],
      reasoningEffort: request.reasoningEffort,
      signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
      onRetry: () => {},
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || (timeoutMs && signals.at(-1)?.aborted && !request.signal?.aborted)) {
      throw new Error(`Vision-модель не ответила за ${Math.round(timeoutMs / 1000)} с. Попробуйте detail=low или другую модель.`);
    }
    throw error;
  }
  return {
    text: result?.text || "",
    model: model.name || model.id,
    usage: result?.usage || null,
    supportsImages: modelSupportsImages(model.name || model.id, "openai"),
  };
});


function normalizeTokenCountingMode(mode) {
  return mode === "auto" ? "auto" : "provider";
}


function clampTokenSetting(value, fallback, { min = 1_000, max = p01.ABSOLUTE_MAX_CONTEXT_TOKENS } = {}) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(numeric)));
}
exports.normalizeTokenCountingMode = normalizeTokenCountingMode;
exports.clampTokenSetting = clampTokenSetting;
