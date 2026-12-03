/**
 * Reasoning effort — shared vocabulary for the renderer request, the agent loop
 * and the OpenAI-compatible adapter.
 *
 * The UI slider exposes four stops: off / low / high / max.
 * Only DeepSeek currently maps them onto real upstream controls:
 *   Chat Completions: { thinking: { type: "enabled"|"disabled" }, reasoning_effort: "low"|"high"|"max" }
 *   (DeepSeek enables thinking by default with effort "high", so the default
 *   stop sends exactly what the API already did before this option existed.)
 *
 * Everything else keeps its historical behaviour: the effort value is ignored,
 * never guessed into a foreign provider protocol.
 */

const REASONING_EFFORTS = ["off", "low", "high", "max"];

/** Aliases accepted from older callers / OpenAI-style clients. */
const EFFORT_ALIASES = {
  none: "off",
  disabled: "off",
  disable: "off",
  false: "off",
  minimal: "low",
  low: "low",
  medium: "high",
  high: "high",
  xhigh: "max",
  ultra: "max",
  max: "max",
};

/** Normalize any effort-ish input to "off" | "low" | "high" | "max" (or null). */
function normalizeReasoningEffort(value) {
  if (value == null || value === "") return null;
  if (typeof value === "object") {
    return normalizeReasoningEffort(value.type || value.effort || value.level || null);
  }
  const key = String(value).trim().toLowerCase();
  if (REASONING_EFFORTS.includes(key)) return key;
  return EFFORT_ALIASES[key] || null;
}

function isDeepSeekModel(model) {
  // The provider config can keep a generic request id (gpt-4o) while the real
  // upstream model name is `deepseek/...`. Check both fields, otherwise the
  // composer's thinking switch is silently dropped and DeepSeek tool loops fail
  // with "reasoning_content must be passed back".
  const id =
    typeof model === "string"
      ? model
      : `${model?.id || ""} ${model?.name || ""}`.trim();
  return /deepseek/i.test(String(id));
}

function isDeepSeekProvider(provider) {
  if (!provider) return false;
  return (
    /deepseek/i.test(String(provider.id || "")) ||
    /deepseek/i.test(String(provider.name || "")) ||
    /deepseek\.com/i.test(String(provider.baseUrl || ""))
  );
}

/**
 * True when the selected model is a DeepSeek endpoint (direct API or the local
 * proxy forwarding to DeepSeek), i.e. when the effort slider is meaningful.
 */
function supportsReasoningEffort(provider, model) {
  return isDeepSeekProvider(provider) || isDeepSeekModel(model);
}

/**
 * DeepSeek Chat Completions controls for one effort stop.
 * Returns null when the effort is unknown / absent (caller keeps defaults).
 */
function deepSeekEffortParams(effort) {
  const normalized = normalizeReasoningEffort(effort);
  if (!normalized) return null;
  if (normalized === "off") {
    return { thinking: { type: "disabled" } };
  }
  return {
    thinking: { type: "enabled" },
    reasoning_effort: normalized,
  };
}

module.exports = {
  REASONING_EFFORTS,
  normalizeReasoningEffort,
  isDeepSeekModel,
  isDeepSeekProvider,
  supportsReasoningEffort,
  deepSeekEffortParams,
};
