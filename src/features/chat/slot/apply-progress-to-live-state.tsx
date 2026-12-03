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
import { visionFallbackFromToolResult, trimLiveState } from "./max-live-tool-activity";
import { visionImagesFromToolResult, stripDemoDesignHtml } from "./vision-images-from-tool-result";
import { summarizeToolResultForLive } from "./summarize-tool-result-for-live";
import type { SessionLiveState } from "./multi-slot-persist";


/** Apply one agent:progress event onto a session's live UI cache (pure). */
function applyProgressToLiveState(state: SessionLiveState, progress: AgentToolProgress): SessionLiveState {
  let next: SessionLiveState = { ...state };

  if (progress.type === "status") {
    const label =
      (typeof progress.label === "string" && progress.label) ||
      (typeof progress.text === "string" ? progress.text : null);
    if (label) next = { ...next, agentStatusLabel: label };
    return next;
  }

  // Background skill scout: merge the payload so scan progress and the final
  // skill list accumulate on one object per session.
  if (progress.type === "skill_scout") {
    const payload = progress.scout;
    if (!payload || typeof payload !== "object") return next;
    return { ...next, skillScout: { ...(next.skillScout || {}), ...payload } };
  }

  // Global memory dig (lever pre-pass or memory_search action=dig mid-turn):
  // a new dig replaces the previous card, ticks merge into it.
  if (progress.type === "memory_dig") {
    const payload = (progress as { dig?: unknown }).dig;
    if (!payload || typeof payload !== "object") return next;
    const dig = payload as MemoryDigView;
    return { ...next, memoryDig: dig.phase === "start" ? { ...dig } : { ...(next.memoryDig || {}), ...dig } };
  }

  // A queued message the user pushed into this turn: the agent has it now, so it
  // becomes a regular user bubble in the transcript.
  if (progress.type === "user_injected") {
    const id = progress.injectId || `inj-${Date.now().toString(36)}`;
    if (next.messages.some((message) => message.id === id)) return next;
    const bubble: ChatMessage = {
      id,
      role: "user",
      content: typeof progress.text === "string" ? progress.text : "",
      timestamp: Date.now(),
      images: progress.injectedImages?.length ? progress.injectedImages : undefined,
    };
    return { ...next, messages: [...next.messages, bubble] };
  }

  if (progress.type === "assistant_thinking") {
    const added = typeof progress.tokenDelta === "number" ? progress.tokenDelta : 0;
    // Native provider reasoning (DeepSeek) arrives as text deltas. Paint it in a
    // live think block immediately; the first delta of each model call resets it
    // so tool rounds never glue several thoughts together.
    if (progress.phase === "reasoning") {
      // Nested subagent reasoning belongs to its own card, never this chat's block.
      if (progress.parentToolCallId) return next;
      const chunk = typeof progress.text === "string" ? progress.text : "";
      if (!chunk && added === 0) return next;
      const base = progress.reset === true ? "" : next.thinkingDraft || "";
      const previous =
        progress.reset === true ? 0 : Number.isFinite(next.thinkingTokens) ? next.thinkingTokens : 0;
      const total = previous + added;
      return {
        ...next,
        thinkingDraft: base + chunk,
        thinkingTokens: total,
        agentStatusLabel: `Thinking${total > 0 ? ` · ≈${total.toLocaleString()} tokens` : "…"}`,
      };
    }
    if (progress.phase === "end") {
      return { ...next, thinkingDraft: null, thinkingTokens: 0, agentStatusLabel: null };
    }
    const previous = Number.isFinite(next.thinkingTokens) ? next.thinkingTokens : 0;
    const total = progress.phase === "start" ? added : previous + added;
    const cycleLabel = progress.thinkCycle && progress.thinkCycleTarget
      ? ` ${progress.thinkCycle}/${progress.thinkCycleTarget}`
      : "";
    return {
      ...next,
      thinkingDraft: progress.text || next.thinkingDraft || "Deep reasoning",
      thinkingTokens: total,
      // Locally tokenized from the actual reasoning stream. Marked approximate because
      // providers may use a different tokenizer and usually report exact usage only at end.
      agentStatusLabel: `Thinking${cycleLabel}${total > 0 ? ` · ≈${total.toLocaleString()} tokens` : ""}`,
    };
  }

  // Final model reasoning (DeepSeek). Kept in the live cache so switching chats
  // mid-turn and the completion path both get the full think block.
  if (
    progress.type === "assistant_text" &&
    !progress.parentToolCallId &&
    typeof progress.reasoning === "string" &&
    progress.reasoning.trim()
  ) {
    next = { ...next, finalReasoning: progress.reasoning };
  }

  if (
    progress.type === "assistant_text" &&
    !progress.parentToolCallId &&
    typeof progress.text === "string" &&
    (progress.delta ? progress.text.length > 0 : progress.text.trim().length > 0)
  ) {
    const text = progress.text;
    // Token stream chunks append into one timeline entry. This avoids hundreds
    // of React/Markdown nodes for a single answer while preserving instant text.
    if (progress.delta) {
      const last = next.liveTimeline[next.liveTimeline.length - 1];
      if (last?.kind === "text") {
        next = {
          ...next,
          // liveTimeline is authoritative while streaming. Keeping a second
          // ever-growing copy in assistantDrafts doubled string allocation for
          // every delta; the initial draft remains as a legacy/fallback value.
          assistantDrafts: next.assistantDrafts,
          liveTimeline: [...next.liveTimeline.slice(0, -1), { ...last, text: `${last.text}${text}` }],
        };
      } else {
        next = {
          ...next,
          assistantDrafts: [...next.assistantDrafts, text],
          liveTimeline: [
            ...next.liveTimeline,
            { kind: "text", id: `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, text },
          ],
        };
      }
    } else {
      const completedText = text.trim();
      next = {
        ...next,
        assistantDrafts: [...next.assistantDrafts, completedText],
        liveTimeline: [
          ...next.liveTimeline,
          {
            kind: "text",
            id: `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            text: completedText,
          },
        ],
      };
    }
  }

  if (progress.parentToolCallId) {
    const current = next.toolActivity;
    const parentIndex = current.findIndex((item) => item.toolCallId === progress.parentToolCallId);
    if (parentIndex !== -1) {
      const parent = current[parentIndex];
      const children = [...(parent.children || [])];
      let units = [...(parent.units || [])];
      let nextParent = parent;
      if (progress.type === "subagent_status") {
        // Batch parent summary (agentId=batch or batch:true) — update header only
        if (progress.batch || progress.agentId === "batch") {
          nextParent = {
            ...parent,
            status: progress.status,
            statusText: progress.text || progress.status,
            description: progress.description || parent.description,
            mode: progress.mode || parent.mode,
            agentId: "batch",
            total: progress.total ?? parent.total,
            completed: progress.completed ?? parent.completed,
            concurrency: progress.concurrency ?? parent.concurrency,
            batch: true,
            units,
          };
        } else if (progress.unit || progress.agentId) {
          // Per-unit live row (batch or single spawn)
          const key = String(progress.agentId || `idx-${progress.index}`);
          // Prefer match by index for queued→running upgrade (queued-0 → sub-xxx)
          let uIdx = -1;
          if (progress.index != null) {
            uIdx = units.findIndex((u) => u.index === progress.index);
          }
          if (uIdx === -1) {
            uIdx = units.findIndex((u) => u.agentId === key || u.agentId === `queued-${progress.index}`);
          }
          const unitRow = {
            agentId: key,
            index: progress.index,
            description: progress.description,
            status: progress.status || "running",
            statusText: progress.text || progress.status || "",
            mode: progress.mode,
            children: uIdx >= 0 ? units[uIdx].children || [] : [],
            ok: progress.status === "done" ? true : progress.status === "error" ? false : undefined,
          };
          if (uIdx === -1) units.push(unitRow);
          else units[uIdx] = { ...units[uIdx], ...unitRow, children: units[uIdx].children || [] };
          // Sort by index for stable UI
          units = units
            .slice()
            .sort((a, b) => (a.index ?? 999) - (b.index ?? 999));
          nextParent = {
            ...parent,
            // Keep parent running while any unit lives; don't overwrite with one unit's title
            status: parent.status === "done" ? parent.status : "running",
            statusText:
              progress.batch || progress.agentId === "batch"
                ? progress.text || parent.statusText
                : parent.statusText || progress.text,
            description: parent.description || progress.description,
            mode: progress.mode || parent.mode,
            agentId: parent.agentId || progress.agentId,
            total: progress.total ?? parent.total,
            units,
          };
        } else {
          // Legacy single spawn_subagent status
          nextParent = {
            ...parent,
            status: progress.status,
            statusText: progress.text || progress.status,
            description: progress.description || parent.description,
            mode: progress.mode || parent.mode,
            agentId: progress.agentId || parent.agentId,
          };
        }
      } else if (progress.type === "tool_start" || progress.type === "tool_end") {
        const childFallback =
          progress.type === "tool_end" ? visionFallbackFromToolResult(progress.result) : undefined;
        const childProgress =
          progress.type === "tool_end"
            ? {
                ...progress,
                result: summarizeToolResultForLive(progress.result),
                ...(childFallback ? { visionFallback: childFallback } : {}),
              }
            : progress;
        // Attach child tool under the matching unit when agentId present (batch)
        if (progress.agentId && progress.agentId !== "batch") {
          let uIdx = units.findIndex((u) => u.agentId === progress.agentId);
          if (uIdx === -1 && progress.index != null) {
            uIdx = units.findIndex((u) => u.index === progress.index);
          }
          if (uIdx === -1) {
            units.push({
              agentId: String(progress.agentId),
              index: progress.index,
              status: "running",
              statusText: progress.name || "",
              children: [childProgress],
            });
          } else {
            const uchildren = [...(units[uIdx].children || [])];
            const cIdx = childProgress.toolCallId
              ? uchildren.findIndex((c) => c.toolCallId === childProgress.toolCallId)
              : -1;
            if (cIdx === -1) uchildren.push(childProgress);
            else uchildren[cIdx] = { ...uchildren[cIdx], ...childProgress };
            units[uIdx] = {
              ...units[uIdx],
              children: uchildren,
              statusText:
                progress.type === "tool_start" && progress.name
                  ? progress.name
                  : units[uIdx].statusText,
            };
          }
          units = units.slice().sort((a, b) => (a.index ?? 999) - (b.index ?? 999));
          nextParent = { ...parent, units };
        } else {
          const childIndex = childProgress.toolCallId
            ? children.findIndex((item) => item.toolCallId === childProgress.toolCallId)
            : -1;
          if (childIndex === -1) children.push(childProgress);
          else children[childIndex] = { ...children[childIndex], ...childProgress };
          nextParent = {
            ...parent,
            children,
            statusText:
              progress.type === "tool_start" && progress.name ? progress.name : parent.statusText,
          };
        }
      }
      const toolActivity = [...current];
      toolActivity[parentIndex] = nextParent;
      next = { ...next, toolActivity };
    }
  } else if (progress.type === "tool_progress" && progress.toolCallId) {
    const idx = next.toolActivity.findIndex((item) => item.toolCallId === progress.toolCallId);
    if (idx !== -1) {
      const toolActivity = [...next.toolActivity];
      toolActivity[idx] = {
        ...toolActivity[idx],
        statusText: progress.text || toolActivity[idx].statusText,
        description: progress.description || toolActivity[idx].description,
      };
      next = { ...next, toolActivity, agentStatusLabel: progress.text || next.agentStatusLabel };
    }
  } else if (progress.name || progress.type === "subagent_status") {
    const displayFallback =
      progress.type === "tool_end" ? visionFallbackFromToolResult(progress.result) : undefined;
    const liveVisionImages =
      progress.type === "tool_end" && (progress.name === "vision" || progress.name === "vision_godot")
        ? visionImagesFromToolResult(progress.result)
        : [];
    const displayProgress =
      progress.type === "tool_end"
        ? {
            ...progress,
            result: summarizeToolResultForLive(progress.result),
            ...(displayFallback ? { visionFallback: displayFallback } : {}),
          }
        : progress;
    // A background spawn returns after scheduling, not after the worker completes.
    // Keep its parent tool live so the small status chip remains honest until a
    // wait_subagents call actually joins the job.
    const isBackgroundSpawn =
      progress.type === "tool_end" &&
      (progress.name === "spawn_subagent" || progress.name === "spawn_subagent_batch") &&
      Boolean(
        progress.result &&
          typeof progress.result === "object" &&
          (progress.result as { background?: unknown }).background === true
      );
    const renderedProgress = isBackgroundSpawn
      ? {
          ...displayProgress,
          type: "tool_start" as const,
          status: "running" as const,
          statusText: "running in background",
        }
      : displayProgress;
    let liveTimeline = next.liveTimeline;
    if (renderedProgress.toolCallId) {
      const hasTool = liveTimeline.some(
        (item) => item.kind === "tool" && item.toolCallId === renderedProgress.toolCallId
      );
      if (!hasTool) {
        liveTimeline = [
          ...liveTimeline,
          { kind: "tool", id: `tool-${renderedProgress.toolCallId}`, toolCallId: renderedProgress.toolCallId },
        ];
      }
    }
    // Tool events may be delivered slightly out of order when calls run in
    // parallel. Keep one canonical row per call ID and never let a late
    // tool_start overwrite an already received tool_end (that made completed
    // tools look permanently pending at the top of the live stack).
    const idx = renderedProgress.toolCallId
      ? next.toolActivity.findIndex((item) => item.toolCallId === renderedProgress.toolCallId)
      : -1;
    let toolActivity: AgentToolProgress[];
    if (idx === -1) {
      toolActivity = [...next.toolActivity, renderedProgress];
    } else if (
      renderedProgress.type === "tool_start" &&
      next.toolActivity[idx].type === "tool_end"
    ) {
      toolActivity = next.toolActivity;
    } else {
      toolActivity = [...next.toolActivity];
      const merged = { ...toolActivity[idx], ...renderedProgress };
      toolActivity[idx] =
        merged.type === "tool_end" && merged.name === "demo_design"
          ? { ...merged, input: stripDemoDesignHtml(merged.input) }
          : merged;
    }
    // Keep think draft for the whole live turn (tools/answer below it).
    // Cleared only on turn end via clearAssistantDrafts — not on tool_start.
    let visionImages = next.visionImages;
    if (liveVisionImages.length) {
      const known = new Set(visionImages.map((image) => image.url));
      const merged = [...visionImages];
      for (const image of liveVisionImages) {
        if (known.has(image.url)) continue;
        known.add(image.url);
        merged.push(image);
      }
      visionImages = merged.slice(-12);
    }
    next = {
      ...next,
      toolActivity,
      liveTimeline,
      visionImages,
    };
  }

  if (progress.type === "todo_update" && Array.isArray(progress.todos)) {
    // Always keep the last valid snapshot from the agent. Empty array means explicit clear
    // (e.g. all tasks completed). Never treat a missing/invalid update as "wipe previous".
    const todos = progress.todos.map((todo) => ({ ...todo }));
    next = {
      ...next,
      // Hide panel only when every task is completed (or list empty).
      agentTodos: todos.some((todo) => todo.status !== "completed") ? todos : [],
    };
  }
  if (
    progress.type === "context_usage" &&
    typeof progress.contextTokens === "number" &&
    progress.contextTokens > 0
  ) {
    next = { ...next, contextTokens: progress.contextTokens };
  }
  if (progress.type === "compact_start" && !progress.parentToolCallId) {
    next = { ...next, compacting: true };
  }
  if (progress.type === "compact_end" && !progress.parentToolCallId) {
    next = {
      ...next,
      compacting: false,
      contextTokens:
        typeof progress.tokensAfter === "number" && progress.tokensAfter > 0
          ? progress.tokensAfter
          : next.contextTokens,
      // Surface compact failure briefly via status label (cleared on next progress/end).
      agentStatusLabel:
        progress.ok === false
          ? `Compact failed${typeof progress.error === "string" && progress.error ? `: ${progress.error}` : ""}`
          : next.agentStatusLabel,
    };
  }
  if (progress.type === "retry" && !progress.parentToolCallId) {
    next = {
      ...next,
      retryInfo: { attempt: progress.attempt || 1, maxRetries: progress.maxRetries || 10 },
    };
  } else if (
    (progress.type === "tool_start" || progress.type === "tool_end") &&
    !progress.parentToolCallId
  ) {
    next = { ...next, retryInfo: null };
  }

  return trimLiveState(next);
}
export { applyProgressToLiveState };
