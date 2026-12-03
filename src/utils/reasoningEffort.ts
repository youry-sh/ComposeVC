import type { AIModel, AIProvider, ReasoningEffort } from "../types";

/** Same default DeepSeek uses when no effort is sent: thinking on, effort high. */
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = "high";

const EFFORT_VALUES: ReasoningEffort[] = ["off", "low", "high", "max"];

/** Defensive read of a persisted / untrusted effort value. */
export function normalizeReasoningEffortValue(value: unknown): ReasoningEffort {
  if (typeof value === "string") {
    const key = value.trim().toLowerCase();
    if ((EFFORT_VALUES as string[]).includes(key)) return key as ReasoningEffort;
    if (key === "none" || key === "disabled") return "off";
    if (key === "minimal") return "low";
    if (key === "medium") return "high";
    if (key === "xhigh" || key === "ultra") return "max";
  }
  if (value && typeof value === "object") {
    const obj = value as { type?: unknown; effort?: unknown; level?: unknown };
    return normalizeReasoningEffortValue(obj.type ?? obj.effort ?? obj.level);
  }
  return DEFAULT_REASONING_EFFORT;
}

/**
 * Effort is meaningful for DeepSeek endpoints only (direct API or the local
 * proxy forwarding to DeepSeek). Everything else hides the slider so no
 * foreign protocol receives a parameter it does not understand.
 */
export function supportsReasoningEffort(
  model?: AIModel | null,
  provider?: AIProvider | null
): boolean {
  if (!model) return false;
  const modelText = `${model.id || ""} ${model.name || ""}`;
  if (/deepseek/i.test(modelText)) return true;
  if (!provider) return false;
  return (
    /deepseek/i.test(`${provider.id || ""} ${provider.name || ""}`) ||
    /deepseek\.com/i.test(provider.baseUrl || "")
  );
}
