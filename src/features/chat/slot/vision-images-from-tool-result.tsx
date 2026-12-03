import {
  AgentToolProgress,
  ChatImageAttachment,
  ChatMessage,
  ChatRequestMessage,
  ChatSessionSummary,
  CompactionInfo,
  MainAgentMode,
  ProviderConfig,
  ReasoningEffort,
  TodoItem,
  TurnStats,
} from "../../../types";
import { visionFallbackFromToolResult } from "./max-live-tool-activity";


function visionImagesFromToolResult(value: unknown): ChatImageAttachment[] {
  let data = value;
  if (typeof data === "string") {
    const raw = data.trim();
    try {
      data = raw.startsWith("{") ? JSON.parse(raw) : data;
    } catch {
      data = value;
    }
  }
  const fallback = visionFallbackFromToolResult(data);
  if (!fallback?.length) return [];
  return fallback.map((image, index) => ({
    id: `vision-${index}-${image.url.slice(-24)}`,
    url: image.url,
    dataUrl: image.url,
    mimeType: image.mimeType,
    name: image.name,
  }));
}


/** A finished demo_design keeps names only — the variants are files on disk by then,
 *  and hundreds of KB of HTML must not sit in the chat history / resent context. */
function stripDemoDesignHtml(input: unknown): unknown {
  if (!input || typeof input !== "object") return input;
  const record = input as Record<string, unknown>;
  if (!Array.isArray(record.variants)) return input;
  return {
    ...record,
    variants: (record.variants as Array<Record<string, unknown>>).map((variant) => ({
      name: variant?.name,
      description: variant?.description,
    })),
  };
}
export { visionImagesFromToolResult, stripDemoDesignHtml };
