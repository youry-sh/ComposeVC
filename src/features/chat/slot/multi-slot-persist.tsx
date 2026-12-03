import ChatPanel, { LiveTimelineItem } from "../panel/ChatPanel";
import type { SkillScoutView } from "../ui/SkillScoutBar";
import type { MemoryDigView } from "../ui/MemoryDigBar";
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


export type MultiSlotPersist = {
  id: string;
  rootPath: string | null;
  sessionId: string | null;
  selectedModelId: string | null;
  agentMode: MainAgentMode;
  reasoningEffort: ReasoningEffort;
};


type QueuedChatMessage = {
  id: string;
  content: string;
  images?: ChatImageAttachment[];
  /** Pushed into the running turn; drops out of the queue once the agent takes it. */
  injecting?: boolean;
};


function messageTextContent(content: ChatRequestMessage["content"] | string | undefined): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (!part || typeof part !== "object") return "";
        if (part.type === "text") return String(part.text || "");
        if ("text" in part && typeof (part as { text?: unknown }).text === "string") {
          return String((part as { text: string }).text);
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return String(content);
}


function imagesFromRequestMessage(message: ChatRequestMessage): ChatImageAttachment[] | undefined {
  if (Array.isArray(message.images) && message.images.length) return message.images;
  if (!Array.isArray(message.content)) return undefined;
  const out: ChatImageAttachment[] = [];
  message.content.forEach((part, index) => {
    if (!part || typeof part !== "object") return;
    if (part.type !== "image_url") return;
    const url = part.image_url?.url;
    if (!url) return;
    out.push({
      id: `hist-img-${index}`,
      url,
      dataUrl: url,
      mimeType: url.startsWith("data:") ? url.slice(5, url.indexOf(";")) || "image/*" : "image/*",
      name: `image-${index + 1}`,
    });
  });
  return out.length ? out : undefined;
}


function buildUserRequestContent(
  text: string,
  images?: ChatImageAttachment[]
): ChatRequestMessage["content"] {
  const trimmed = (text || "").trim();
  if (!images?.length) return trimmed;
  const parts: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string } }
  > = [];
  if (trimmed) parts.push({ type: "text", text: trimmed });
  for (const img of images) {
    const url = img.url || img.dataUrl || "";
    if (!url) continue;
    parts.push({ type: "image_url", image_url: { url } });
  }
  return parts.length ? parts : trimmed;
}


/** A composer request held back until the user confirms the send (memory lever on). */
type PendingChatSend = {
  /** What the user typed, kept separately so a rejection can give it back to the composer. */
  text: string;
  /** The exact turn that will be sent (text + attached files block). */
  content: string;
  images?: ChatImageAttachment[];
};


/** In-memory live UI for a chat session (survives switching to another chat and back). */
type SessionLiveState = {
  messages: ChatMessage[];
  toolActivity: AgentToolProgress[];
  assistantDrafts: string[];
  liveTimeline: LiveTimelineItem[];
  /** Images inspected by vision tools during the current turn. */
  visionImages: ChatImageAttachment[];
  /** Ephemeral model think/reasoning — never persisted into ChatMessage[]. */
  thinkingDraft: string | null;
  /** Reasoning of the finished model call — attached to the answer bubble on completion. */
  finalReasoning: string | null;
  /** Running local token count for the current visible think process. */
  thinkingTokens: number;
  agentTodos: TodoItem[];
  contextTokens: number | null;
  compactionBanner: CompactionInfo | null;
  agentStatusLabel: string | null;
  retryInfo: { attempt: number; maxRetries: number } | null;
  compacting: boolean;
  /** Background skill scout of this session (live scan + the final skill list). */
  skillScout: SkillScoutView | null;
  /** Timed global-memory dig of this session (countdown + the briefing it handed over). */
  memoryDig: MemoryDigView | null;
};
export { messageTextContent, imagesFromRequestMessage, buildUserRequestContent };
export type { QueuedChatMessage, PendingChatSend, SessionLiveState };
