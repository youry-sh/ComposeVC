import type { AgentToolProgress } from "./agent-tool-progress";
export interface FileNode {
  id: string;
  name: string;
  type: "file" | "folder";
  children?: FileNode[];
  language?: string;
  content?: string;
  path: string;
}


/** Attached / rendered chat image (data URL or remote URL). */
export interface ChatImageAttachment {
  id: string;
  /** Primary display / send URL (usually data:image/...;base64,...) */
  url: string;
  /** Alias of url for older callers */
  dataUrl?: string;
  mimeType?: string;
  name?: string;
  width?: number;
  height?: number;
}


/** End-of-answer summary shown under the final reply of a turn. */
export interface TurnStats {
  /** Whole turn wall time, ms. */
  totalMs: number;
  /** From the turn start to the first streamed token (text or reasoning), ms. */
  firstTokenMs: number | null;
  /** Streaming time of all model calls (first token → end), ms. */
  generationMs: number;
  /** Time spent waiting on the model, ms. */
  modelMs: number;
  modelCalls: number;
  /** Sum of tool execution time (parallel tools overlap), ms. */
  toolMs: number;
  toolCalls: number;
  promptTokens?: number;
  completionTokens?: number;
  /** Usage numbers are local estimates (provider did not report them). */
  estimated?: boolean;
  contextTokens?: number;
  contextLimit?: number;
  modelName?: string;
  finishedAt: number;
}


export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  toolSteps?: AgentToolProgress[];
  /** User or assistant images shown in the bubble (click → lightbox). */
  images?: ChatImageAttachment[];
  reasoningContent?: string;
  /** Final answer of a turn: work time, speed and token summary. */
  runStats?: TurnStats;
  /** Context filler (the composer cube): sent to the model, never rendered in the feed. */
  hidden?: boolean;
}


export type RunnerTrigger =
  | { type: "interval"; intervalMinutes: number }
  /** Fixed local times of day ("HH:MM"); `days` = weekdays (0 = Sun), empty = every day. */
  | { type: "daily"; times: string[]; days: number[] }
  /** One run at a timestamp. */
  | { type: "once"; at: number }
  | { type: "off" };


export interface RunnerStats {
  totalRuns: number;
  totalErrors: number;
  totalToolCalls: number;
  lastMessage?: string | null;
}


export interface RunnerJob {
  id: string;
  name: string;
  prompt: string;
  modelId: string;
  rootPath?: string | null;
  projectName?: string | null;
  enabled: boolean;
  trigger: RunnerTrigger;
  maxRetries?: number;
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number | null;
  nextRunAt?: number | null;
  lastStatus?: string | null;
  lastError?: string | null;
  lastReportId?: string | null;
  stats?: RunnerStats;
  running?: boolean;
  queued?: boolean;
  /** Schema version stored in `runners/<id>.json` (spec M15); absent or 1 = legacy file. */
  version?: number;
  /** Schema version reported by main via `runner:list` / `runner:get` (M16). */
  schemaVersion?: number;
  /** Main flagged the file as written by a newer app version — edits are blocked (M15). */
  readOnly?: boolean;
  /** Present only for entries read from `runners/.trash` (soft-deleted, M7). */
  deletedAt?: number | null;
  /** Number of reports that belong to the runner (trash list / delete confirmation). */
  reportCount?: number;
}
