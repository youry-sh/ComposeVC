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


/**
 * Vision tool rows store the inspected pictures on the tool message itself.
 * These base64 copies are used only by the chat preview card when the original
 * file (a temp render, often deleted) is gone. They are kept out of `result`
 * so model-facing tool history never carries base64.
 */
function visionFallbackImages(images?: ChatImageAttachment[]): AgentToolProgress["visionFallback"] {
  const list = (images || []).filter((image) => Boolean(image && image.url));
  if (!list.length) return undefined;
  return list.map((image, index) => ({
    name: image.name || `image-${index + 1}`,
    mimeType: image.mimeType,
    url: image.url,
  }));
}
export { visionFallbackImages };
