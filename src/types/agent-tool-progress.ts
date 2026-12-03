import type { ChatImageAttachment } from "./file-node";
import type { MainAgentMode } from "./web-search-config";
import type { TodoItem } from "./chat-execution-response";



export interface AgentToolProgress {
  type:
    | "tool_start"
    | "tool_end"
    | "tool_limit"
    | "assistant_text"
    /** Ephemeral model reasoning — live UI only, never persisted into chat messages. */
    | "assistant_thinking"
    | "compact_start"
    | "compact_end"
    | "auto_continue"
    | "retry"
    | "todo_update"
    | "subagent_status"
    | "skill_scout"
    | "memory_dig"
    /** A queued user message was pushed into the running turn (agent sees it now). */
    | "user_injected"
    | "context_usage"
    | "ask_user"
    | "ask_otp"
    | "status"
    | "tool_progress"
    | "work_timer";
  toolCallId?: string;
  name?: string;
  /** Last tool the agent started and where it is digging. */
  toolName?: string;
  toolDetail?: string;
  text?: string;
  /** assistant_text is an incremental token chunk rather than a completed assistant turn. */
  delta?: boolean;
  /** Human-readable status line. */
  label?: string;
  phase?: string;
  /** Visible think-process metadata. Raw private reasoning is never sent to the UI. */
  processId?: string;
  tokenDelta?: number;
  /** assistant_thinking: first delta of a new model call — start a fresh think block. */
  reset?: boolean;
  /** assistant_text (final): reasoning of that model call, attached to the answer. */
  reasoning?: string;
  thinkCycle?: number;
  thinkCycleTarget?: number;
  agentMode?: MainAgentMode | string;
  /** user_injected: queue item id, its text (`text`) and images. */
  injectId?: string;
  injectedImages?: ChatImageAttachment[];
  /** Timed global-memory dig (`type === "memory_dig"`) — countdown ticks and the final briefing. */
  dig?: Record<string, unknown>;
  /** Background skill scout (`type === "skill_scout"`) — scan progress and the
      skills the main agent is ordered to load for this turn. */
  scout?: {
    phase?: "start" | "scan" | "select" | "done" | "error";
    total?: number;
    scanned?: number;
    available?: number;
    unavailable?: number;
    chunks?: number;
    chunk?: number;
    matched?: number;
    candidates?: number;
    fallback?: boolean;
    partial?: boolean;
    skills?: Array<{ slug: string; name?: string; description?: string; why?: string }>;
    note?: string;
    model?: string;
    elapsedMs?: number;
  };
  input?: unknown;
  ok?: boolean;
  /** Optional short error text (e.g. compact_end failure). */
  error?: string;
  result?: unknown;
  /** vision only: base64 copies from the tool message for the chat preview card. */
  visionFallback?: Array<{ name?: string; mimeType?: string; url: string }>;
  reason?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  removedCount?: number;
  /** Live context window usage (updated after model steps and tools). */
  contextTokens?: number;
  estimated?: boolean;
  notification?: { title?: string; body?: string };
  kind?: string;
  iteration?: number;
  attempt?: number;
  maxRetries?: number;
  todos?: TodoItem[];
  limit?: number;
  attempted?: number;
  agentId?: string;
  /** When set, this progress belongs to a nested subagent under the parent spawn tool. */
  parentToolCallId?: string;
  status?: "running" | "done" | "stopped" | "error" | "queued";
  stage?: string;
  tool?: string;
  description?: string;
  mode?: string;
  /** Resolved model config id (may differ from API name). */
  modelId?: string;
  /** API model name sent to the provider. */
  modelName?: string;
  /** Human label for UI (prefer name over stale id like gpt-4o). */
  displayLabel?: string;
  /** Nested child tool steps (filled by the UI for spawn_subagent). */
  children?: AgentToolProgress[];
  statusText?: string;
  /** Which chat session this progress belongs to (multi-session runs). */
  sessionId?: string;
  runId?: string;
  agentName?: string;
  specialty?: string;
  /** Agent identity of a lane (icon key + `#rrggbb` accent colour). */
  icon?: string;
  color?: string;
  /** Full report returned by an agent (never truncated by the backend). */
  answer?: string;
  task?: string;
  startedAt?: number;
  finishedAt?: number;
  durationMs?: number;
  modelNote?: string | null;
  /** Resolved model label of the agent run (UI chip). */
  model?: string;
  /** 1-based position while the agent waits for a parallel slot. */
  queuePosition?: number | null;
  /** spawn_subagent_batch: unit index 0..n-1 */
  index?: number;
  /** spawn_subagent_batch: total units */
  total?: number;
  completed?: number;
  concurrency?: number;
  /** True for per-unit progress rows inside a batch */
  unit?: boolean;
  /** True for parent batch summary card */
  batch?: boolean;
  queued?: boolean;
  /**
   * Batch parent only: live map of units (by agentId or index).
   * Filled by MultiChatSlot from subagent_status unit events.
   */
  units?: Array<{
    agentId: string;
    index?: number;
    description?: string;
    status?: string;
    statusText?: string;
    mode?: string;
    children?: AgentToolProgress[];
    answer?: string;
    ok?: boolean;
  }>;
}
