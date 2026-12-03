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
import { messageTextContent, imagesFromRequestMessage } from "./multi-slot-persist";
import { visionFallbackImages } from "./vision-fallback-images";


function toVisibleChatMessages(
  list: ChatRequestMessage[] | undefined,
  idPrefix: string,
  timestamp = Date.now()
): ChatMessage[] {
  const visible: ChatMessage[] = [];
  const HIDDEN = new Set([
    "Continue exactly where you left off. Keep working autonomously until the task is fully complete, then give the final answer.",
    "You have reached the maximum number of steps for this turn. Stop calling tools now and reply with a clear final summary of everything you completed, and what (if anything) still remains to be done.",
    "You still have unfinished Agent Tasks in your todo list. Do not give the final answer yet. Continue working, and mark every completed task with the todo tool before finishing.",
  ]);

  /**
   * Internal agent continue/todo boards must never appear as user bubbles.
   * Keep in sync with electron/agent/compact.cjs isInternalAgentNudge.
   */
  const isHiddenUserNudge = (content: ChatRequestMessage["content"] | string): boolean => {
    const text = messageTextContent(content).trim();
    if (!text) return true;
    if (HIDDEN.has(text)) return true;
    if (text.startsWith("Continue exactly where you left off.")) return true;
    if (text.startsWith("You have reached the maximum number of steps for this turn.")) return true;
    if (text.startsWith("You still have unfinished Agent Tasks")) return true;
    if (text.startsWith("TODO IS ON THIS TURN:")) return true;
    if (text.includes("OPEN AGENT TASKS (") && text.includes("unfinished")) return true;
    if (text.includes("close finished ones before the final answer")) return true;
    if (text.startsWith("## code_impact_nudge") || text.startsWith("## code_impact_soft_allow")) return true;
    if (text.includes("todo action=complete id=") && text.includes("OPEN AGENT TASKS")) {
      return true;
    }
    return false;
  };

  // Only tools accumulate during a turn. Mid-turn AI narration (preamble / status lines
  // between tool batches) is dropped on reload — only the last pure-text assistant reply
  // of the turn is shown as the final answer.
  const toolSteps: AgentToolProgress[] = [];
  /** Images the vision tool inspected during this turn — shown as chat thumbnails. */
  let toolTurnImages: ChatImageAttachment[] = [];
  let pendingFinalText: string | null = null;
  let pendingFinalImages: ChatImageAttachment[] | undefined;
  let pendingFinalReasoning: string | null = null;
  let pendingFinalStats: TurnStats | undefined;
  const pendingToolCalls = new Map<string, { name: string; input?: unknown }>();

  const parseToolResult = (content: string, isError: boolean): unknown => {
    if (isError || !content) return content;
    try {
      return JSON.parse(content) as unknown;
    } catch {
      return content;
    }
  };

  const flushTurn = () => {
    if (toolSteps.length > 0) {
      visible.push({
        id: `${idPrefix}-${visible.length}`,
        role: "assistant",
        content: "",
        timestamp,
        toolSteps: [...toolSteps],
        images: toolTurnImages.length ? [...toolTurnImages] : undefined,
      });
      toolSteps.length = 0;
      toolTurnImages = [];
    }
    // Clear pending call map between real user turns so ids never leak across turns.
    pendingToolCalls.clear();
    if (pendingFinalText || pendingFinalImages?.length || pendingFinalReasoning) {
      visible.push({
        id: `${idPrefix}-${visible.length}`,
        role: "assistant",
        content: pendingFinalText || "",
        timestamp,
        images: pendingFinalImages,
        reasoningContent: pendingFinalReasoning || undefined,
        runStats: pendingFinalStats,
      });
      pendingFinalText = null;
      pendingFinalImages = undefined;
      pendingFinalReasoning = null;
      pendingFinalStats = undefined;
    } else if (pendingFinalStats && visible.length && visible[visible.length - 1].role === "assistant") {
      // Turn ended on a tools card with no text: the summary goes under it.
      visible[visible.length - 1] = { ...visible[visible.length - 1], runStats: pendingFinalStats };
      pendingFinalStats = undefined;
    }
  };

  for (const message of list || []) {
    // Context filler stays in the transcript (the model must see it) but never
    // becomes a bubble — it is pure noise by design.
    if (message.hidden === true) {
      visible.push({
        id: `${idPrefix}-hidden-${visible.length}`,
        role: "assistant",
        content: messageTextContent(message.content),
        timestamp,
        hidden: true,
      });
      continue;
    }
    // Assistant with tools: hide any narration that came with the call (status/preamble).
    // Also drop buffered mid-turn text — more tools mean that text was intermediate.
    if (message.role === "assistant" && message.toolCalls?.length) {
      pendingFinalText = null;
      pendingFinalImages = undefined;
      pendingFinalReasoning = null;
      for (const call of message.toolCalls) {
        if (call?.id) pendingToolCalls.set(call.id, { name: call.name, input: call.input });
      }
      continue;
    }

    if (message.role === "tool") {
      // Tools after a buffered text reply → that text was mid-turn status, hide it.
      pendingFinalText = null;
      pendingFinalImages = undefined;
      pendingFinalReasoning = null;
      const pending = message.toolCallId ? pendingToolCalls.get(message.toolCallId) : undefined;
      const raw = String(message.content ?? "");
      const isError = raw.startsWith("Error:");
      const parsedResult = parseToolResult(raw, isError);
      const toolImages = imagesFromRequestMessage(message);
      if (
        !isError &&
        (message.toolName === "vision" || message.toolName === "vision_godot") &&
        toolImages?.length
      ) {
        const known = new Set(toolTurnImages.map((image) => image.url));
        for (const image of toolImages) {
          if (!image.url || known.has(image.url)) continue;
          known.add(image.url);
          toolTurnImages.push(image);
        }
      }
      toolSteps.push({
        type: "tool_end",
        toolCallId: message.toolCallId,
        name: message.toolName || pending?.name || "tool",
        input: pending?.input,
        ok: !isError,
        result: parsedResult,
        ...(message.toolName === "vision" || message.toolName === "vision_godot"
          ? { visionFallback: visionFallbackImages(toolImages) }
          : {}),
      });
      if (message.toolCallId) pendingToolCalls.delete(message.toolCallId);
      continue;
    }

    if (message.role === "user") {
      // Skip hidden continue/todo prompts WITHOUT flushing — keeps one tool card per turn.
      const userText = messageTextContent(message.content);
      const userImages = imagesFromRequestMessage(message);
      // Empty text + no images → treat as hidden/empty
      if (!userImages?.length && isHiddenUserNudge(message.content || "")) continue;
      if (!userText.trim() && !userImages?.length) continue;
      // Internal nudges never carry images — if text is a nudge, hide even with empty images.
      if (userText.trim() && isHiddenUserNudge(userText) && !userImages?.length) continue;
      // Dedupe consecutive same-text user bubbles (e.g. multimodal + plain-text re-inject
      // after a bad hasUser compare left two rows for one request). Prefer the richer one.
      const prev = visible[visible.length - 1];
      if (
        prev &&
        prev.role === "user" &&
        (prev.content || "").trim() === userText.trim()
      ) {
        const prevImgs = prev.images?.length || 0;
        const nextImgs = userImages?.length || 0;
        if (nextImgs > prevImgs) {
          visible[visible.length - 1] = {
            ...prev,
            content: userText,
            images: userImages,
          };
        }
        continue;
      }
      flushTurn();
      visible.push({
        id: `${idPrefix}-${visible.length}`,
        role: "user",
        content: userText,
        timestamp,
        images: userImages,
      });
      continue;
    }

    // Pure assistant text: keep only the latest as candidate final answer.
    // If tools follow later, it will be discarded above.
    const assistantText = messageTextContent(message.content).trim();
    const assistantImages = imagesFromRequestMessage(message);
    const assistantReasoning = typeof message.reasoning_content === "string" ? message.reasoning_content : "";
    if (
      message.role === "assistant" &&
      (assistantText || assistantImages?.length || assistantReasoning) &&
      !message.toolCalls?.length
    ) {
      pendingFinalText = assistantText || "";
      pendingFinalImages = assistantImages;
      pendingFinalReasoning = assistantReasoning.trim() ? assistantReasoning : null;
      pendingFinalStats = message.runStats;
    }
  }
  flushTurn();
  return visible;
}
export { toVisibleChatMessages };
