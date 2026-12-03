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
import type { SessionLiveState } from "./multi-slot-persist";


const MAX_LIVE_TOOL_ACTIVITY = 80;

/** Timeline items are tiny refs (only the newest text renders) — keep long turns intact. */
const MAX_LIVE_TIMELINE = 400;

const MAX_ASSISTANT_DRAFTS = 24;

const MAX_UNIT_CHILDREN = 40;

const UI_PROGRESS_FLUSH_MS = 48;


function trimLiveState(state: SessionLiveState): SessionLiveState {
  let next = state;
  if (next.toolActivity.length > MAX_LIVE_TOOL_ACTIVITY) {
    next = {
      ...next,
      toolActivity: next.toolActivity.slice(-MAX_LIVE_TOOL_ACTIVITY),
    };
  }
  if (next.liveTimeline.length > MAX_LIVE_TIMELINE) {
    next = {
      ...next,
      liveTimeline: next.liveTimeline.slice(-MAX_LIVE_TIMELINE),
    };
  }
  if (next.assistantDrafts.length > MAX_ASSISTANT_DRAFTS) {
    next = {
      ...next,
      assistantDrafts: next.assistantDrafts.slice(-MAX_ASSISTANT_DRAFTS),
    };
  }
  if (next.toolActivity.some((t) => (t.units?.length || 0) > 0 || (t.children?.length || 0) > MAX_UNIT_CHILDREN)) {
    next = {
      ...next,
      toolActivity: next.toolActivity.map((t) => {
        let units = t.units;
        if (Array.isArray(units) && units.length) {
          units = units.map((u) =>
            Array.isArray(u.children) && u.children.length > MAX_UNIT_CHILDREN
              ? { ...u, children: u.children.slice(-MAX_UNIT_CHILDREN) }
              : u
          );
        }
        let children = t.children;
        if (Array.isArray(children) && children.length > MAX_UNIT_CHILDREN) {
          children = children.slice(-MAX_UNIT_CHILDREN);
        }
        if (units === t.units && children === t.children) return t;
        return { ...t, units, children };
      }),
    };
  }
  return next;
}


function emptyLiveState(): SessionLiveState {
  return {
    messages: [],
    toolActivity: [],
    assistantDrafts: [],
    liveTimeline: [],
    visionImages: [],
    thinkingDraft: null,
    finalReasoning: null,
    thinkingTokens: 0,
    agentTodos: [],
    contextTokens: null,
    compactionBanner: null,
    agentStatusLabel: null,
    retryInfo: null,
    compacting: false,
    skillScout: null,
    memoryDig: null,
  };
}


/** Base64 copies carried by the raw vision result — renderer-only preview fallback. */
function visionFallbackFromToolResult(value: unknown): AgentToolProgress["visionFallback"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const images = (value as { __images?: unknown }).__images;
  if (!Array.isArray(images)) return undefined;
  const out = images
    .map((image, index) => {
      if (!image || typeof image !== "object") return null;
      const record = image as Record<string, unknown>;
      const url = typeof record.url === "string" ? record.url : "";
      if (!url) return null;
      return {
        name: typeof record.name === "string" ? record.name : `image-${index + 1}`,
        mimeType: typeof record.mimeType === "string" ? record.mimeType : undefined,
        url,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  return out.length ? out : undefined;
}
export { MAX_LIVE_TOOL_ACTIVITY, MAX_LIVE_TIMELINE, MAX_ASSISTANT_DRAFTS, MAX_UNIT_CHILDREN, UI_PROGRESS_FLUSH_MS, trimLiveState, emptyLiveState, visionFallbackFromToolResult };
