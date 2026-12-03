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
import { buildUserRequestContent } from "./multi-slot-persist";
import { serializeToolResultContent } from "./labels";


/**
 * UI ChatMessage[] → agent ChatRequestMessage[].
 * Reconstructs assistant.toolCalls + role=tool rows from toolSteps so compact/send
 * round-trips do not drop tool history.
 */
function toRequestMessages(list: ChatMessage[]): ChatRequestMessage[] {
  const out: ChatRequestMessage[] = [];
  for (const message of list || []) {
    if (message.role === "user") {
      const req: ChatRequestMessage = {
        role: "user",
        content: buildUserRequestContent(message.content, message.images),
      };
      if (message.images?.length) req.images = message.images;
      if (message.hidden === true) req.hidden = true;
      out.push(req);
      continue;
    }

    const steps = Array.isArray(message.toolSteps) ? message.toolSteps : [];
    const toolSteps = steps.filter(
      (step) =>
        step &&
        step.name &&
        step.type !== "assistant_text" &&
        step.type !== "todo_update" &&
        step.type !== "context_usage" &&
        step.type !== "retry" &&
        step.type !== "compact_start" &&
        step.type !== "compact_end" &&
        step.type !== "auto_continue" &&
        step.type !== "status" &&
        step.type !== "subagent_status"
    );

    if (toolSteps.length > 0) {
      // Dedupe by toolCallId (keep last), preserve first-seen order — same as historical UI.
      const byId = new Map<string, AgentToolProgress>();
      const order: string[] = [];
      toolSteps.forEach((step, index) => {
        const key = step.toolCallId || `${step.name}-${index}`;
        if (!byId.has(key)) order.push(key);
        byId.set(key, step);
      });
      const unique = order.map((key) => byId.get(key)!);
      const toolCalls = unique.map((step, index) => ({
        id: step.toolCallId || `ui-tool-${index}`,
        name: step.name || "tool",
        input: step.input,
      }));
      out.push({ role: "assistant", content: "", toolCalls });
      unique.forEach((step, index) => {
        out.push({
          role: "tool",
          toolCallId: step.toolCallId || toolCalls[index]?.id,
          toolName: step.name || "tool",
          content: serializeToolResultContent(step),
        });
      });
      if (message.content?.trim()) {
        out.push({ role: "assistant", content: message.content, ...(message.runStats ? { runStats: message.runStats } : {}) });
      }
      continue;
    }

    if (message.role === "assistant") {
      const req: ChatRequestMessage = {
        role: "assistant",
        content: message.content,
      };
      if (message.reasoningContent) req.reasoning_content = message.reasoningContent;
      if (message.hidden === true) req.hidden = true;
      // Keep the saved summary through the next turn's re-save.
      if (message.runStats) req.runStats = message.runStats;
      out.push(req);
      continue;
    }

    out.push({ role: message.role, content: message.content });
  }
  return out;
}
export { toRequestMessages };
