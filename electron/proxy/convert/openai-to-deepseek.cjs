const { openaiToOpenAIRequest } = require("./openai-passthrough.cjs");

/**
 * DeepSeek thinking controls (OpenAI wire format):
 *   {"thinking": {"type": "enabled" | "disabled"}}
 *   {"reasoning_effort": "low" | "high" | "max"}
 *
 * Clients speak the wider OpenAI effort vocabulary, so map it onto the three
 * DeepSeek levels exactly as api-docs.deepseek.com documents them. "none"/"off"
 * is not an effort level — it disables thinking altogether.
 */
const EFFORT_MAP = {
  minimal: "low",
  low: "low",
  medium: "high",
  high: "high",
  xhigh: "high",
  max: "max",
  ultra: "max",
};
const EFFORT_OFF = new Set(["none", "off", "disabled", "disable", "false"]);

function normalizeThinking(value) {
  if (value == null) return null;
  if (typeof value === "boolean") return { type: value ? "enabled" : "disabled" };
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if (key === "enabled" || key === "disabled") return { type: key };
    if (EFFORT_OFF.has(key)) return { type: "disabled" };
    return null;
  }
  if (typeof value === "object" && typeof value.type === "string") {
    const key = value.type.trim().toLowerCase();
    if (key === "enabled" || key === "disabled") return { type: key };
  }
  return null;
}

function openaiToDeepSeekRequest(openaiBody, opts = {}) {
  const out = openaiToOpenAIRequest(openaiBody, opts);
  const rawEffort =
    out.reasoning_effort ??
    openaiBody.reasoning_effort ??
    openaiBody.reasoning?.effort ??
    null;
  const clientThinking =
    normalizeThinking(out.thinking) ?? normalizeThinking(openaiBody.thinking);
  delete out.thinking;

  if (rawEffort != null && String(rawEffort).trim()) {
    const key = String(rawEffort).trim().toLowerCase();
    if (EFFORT_OFF.has(key)) {
      delete out.reasoning_effort;
      out.thinking = { type: "disabled" };
    } else {
      const mapped = EFFORT_MAP[key];
      if (mapped) out.reasoning_effort = mapped;
      else delete out.reasoning_effort;
      out.thinking = clientThinking || { type: "enabled" };
    }
  } else if (clientThinking) {
    out.thinking = clientThinking;
  }
  return out;
}

module.exports = {
  openaiToDeepSeekRequest,
};
