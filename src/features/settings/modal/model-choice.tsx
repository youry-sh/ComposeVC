import { ProviderConfig, TokenCountingMode, ParallelSearchMode, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats } from "../../../types";


/* ---------------------------------------------------------------------------
 * AI Runtime tab: model choices, floating model picker, two-column workspace.
 * Presentation only — every edit still flows through updateAiRuntime.
 * ------------------------------------------------------------------------- */

type ModelChoice = {
  value: string;
  label: string;
  providerName: string;
  modelName: string;
  contextLabel: string;
  providerId: string;
};


const INHERIT_MODEL_LABEL = "Same as main model (default)";


function formatContextLabel(limit?: number): string {
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) return "";
  if (limit >= 1000) {
    const k = limit / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k ctx`;
  }
  return `${limit} ctx`;
}


function buildModelChoices(draft: ProviderConfig): ModelChoice[] {
  return draft.models.map((model) => {
    const provider = draft.providers.find((p) => p.id === model.providerId);
    const apiName = model.name || model.id;
    const idHint = model.id && model.id !== apiName ? ` · id ${model.id}` : "";
    return {
      value: model.id,
      label: provider ? `${provider.name} / ${apiName}${idHint}` : `${apiName}${idHint}`,
      providerName: provider ? provider.name : "Unassigned provider",
      modelName: apiName,
      contextLabel: formatContextLabel(model.contextLimit),
      providerId: model.providerId || "",
    };
  });
}


/** Deterministic provider hue so one provider always reads the same across the tab. */
function providerAccent(providerId: string): string {
  if (!providerId) return "var(--accent)";
  let hash = 0;
  for (let i = 0; i < providerId.length; i += 1) hash = (hash * 31 + providerId.charCodeAt(i)) % 360;
  return `hsl(${hash} 58% 54%)`;
}
export { INHERIT_MODEL_LABEL, formatContextLabel, buildModelChoices, providerAccent };
export type { ModelChoice };
