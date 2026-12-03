

function pickUsageFromChunk(ch) {
  if (!ch || typeof ch !== "object") return null;
  if (ch.usage && typeof ch.usage === "object") return ch.usage;
  return null;
}


/**
 * Per-request stream usage merge (OmniRoute-aligned via usageStats.mergeUsageSnapshots).
 * Does NOT sum every SSE chunk — keeps one request context (max of progressive fields).
 */
function mergeUsage(prev, next) {
  try {
    const { mergeUsageSnapshots } = require("../usageStats.cjs");
    return mergeUsageSnapshots(prev, next);
  } catch {
    if (!next) return prev || null;
    if (!prev) return { ...next };
    const pIn = Number(prev.prompt_tokens ?? prev.input_tokens ?? 0) || 0;
    const pOut = Number(prev.completion_tokens ?? prev.output_tokens ?? 0) || 0;
    const nIn = Number(next.prompt_tokens ?? next.input_tokens ?? 0) || 0;
    const nOut = Number(next.completion_tokens ?? next.output_tokens ?? 0) || 0;
    const prompt = Math.max(pIn, nIn);
    const completion = Math.max(pOut, nOut);
    return {
      ...prev,
      ...next,
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
    };
  }
}
module.exports = { pickUsageFromChunk, mergeUsage };
