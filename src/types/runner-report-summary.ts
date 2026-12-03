import type { ChatImageAttachment, TurnStats } from "./file-node";


export interface RunnerReportSummary {
  id: string;
  runnerId: string;
  runnerName: string;
  trigger?: string;
  message?: string | null;
  startedAt: number;
  finishedAt?: number | null;
  status: string;
  modelId?: string | null;
  modelName?: string | null;
  prompt?: string;
  summary?: string;
  error?: string | null;
  usage?: unknown;
  toolCount?: number;
}


export interface RunnerReport extends RunnerReportSummary {
  text?: string;
  toolSteps?: Array<{
    at?: number;
    type?: string;
    name?: string;
    label?: string;
    ok?: boolean;
    error?: string | null;
  }>;
  /** Boot id of the window that produced the report (D7) — detects runs of another window. */
  bootId?: string;
  /** Retry attempt number of this run (M3 / M10 verdict header). */
  attempt?: number;
  /** Hidden by the user (M8): the file stays on disk, `reports:list` excludes it. */
  hidden?: boolean;
  /** `finishedAt - startedAt` in ms (M11 index field). */
  durationMs?: number;
}


/**
 * Row of `userData/runners/.trash/<id>-<ts>/` as returned by `listDeletedRunners`
 * (`runner:trash:list`, spec M7).
 */
export interface RunnerTrashEntry {
  id: string;
  name: string;
  /** Timestamp of the soft-delete (0 when main did not provide one). */
  deletedAt: number;
  /** How many reports are kept for the deleted runner. */
  reportCount: number;
  /**
   * Directory name of the trash row: `runners/.trash/<entryName>/` (`<id>-<ts>`).
   * Only main knows it; a missing value stays `undefined` (never synthesised),
   * because a hard delete of the row must address it exactly.
   */
  entryName?: string;
  /** When the row is purged automatically (main: `deletedAt + ttl`), if provided. */
  expiresAt?: string | number;
}


/**
 * Payload of the `runner:progress` event (spec 5.5). Every field is optional:
 * the event is additive over the older `{runnerId, reportId, progress}` shape and
 * consumers must ignore events for foreign `runnerId` (M4).
 */
export interface RunnerProgressPayload {
  runnerId?: string;
  reportId?: string | null;
  status?: string;
  startedAt?: number | null;
  finishedAt?: number | null;
  toolCount?: number;
  lastToolName?: string | null;
  attempt?: number;
  /** Monotonic per runner; events with `seq` <= known are dropped in the UI (M4). */
  seq?: number;
  progress?: unknown;
}


export type ChatRequestRole = "system" | "user" | "assistant" | "tool";


/** OpenAI multimodal content part (subset used by the agent). */
export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: string } };


export interface ChatRequestMessage {
  role: ChatRequestRole;
  /** Plain text or OpenAI multimodal parts (vision). */
  content: string | ChatContentPart[];
  toolCalls?: Array<{ id: string; name: string; input?: unknown }>;
  reasoning_content?: string;
  toolCallId?: string;
  toolName?: string;
  /** Optional parallel image list (normalized into content by adapters). */
  images?: ChatImageAttachment[];
  /** Saved end-of-answer summary of the turn (UI only; adapters never send it). */
  runStats?: TurnStats;
  /** Context filler: part of the prompt, never shown as a chat bubble. */
  hidden?: boolean;
}


export type ProviderFormat = "openai" | "openai-compat" | "anthropic" | "gemini";


export interface AIProvider {
  id: string;
  /** UI label (settings / selectors). Does not affect API protocol. */
  name: string;
  type: ProviderFormat;
  baseUrl: string;
  apiKey: string;
}
