import type { ChatRequestMessage } from "./runner-report-summary";
import type { TokenUsage } from "./mini-agent-execution-request";


export interface ChatSession {
  sessionId: string;
  title?: string;
  messages: ChatRequestMessage[];
  updatedAt: number;
  usage?: TokenUsage;
  contextTokens?: number;
  /**
   * Per-chat one-shot mode: first request runs to completion with full turn context;
   * the next user send wipes all prior transcript so every new request is a fresh context.
   */
  oneShot?: boolean;
  /** Per-chat skill scout lever: the turn recommends project skills before the agent loop. */
  skillScout?: boolean;
}


export interface ChatSessionSummary {
  sessionId: string;
  title: string;
  updatedAt: number;
  messageCount: number;
  /** Client-side: agent is running in this session (background-capable). */
  running?: boolean;
  /** Per-chat one-shot context mode (persisted with the session). */
  oneShot?: boolean;
  /** Per-chat skill scout lever (persisted with the session). */
  skillScout?: boolean;
}


/** A single server-side history page. The renderer never needs to load every chat at once. */
export interface ChatSessionPage {
  sessions: ChatSessionSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  query: string;
}


/** A manually saved reference to a chat ID, stored in the user's JSON history. */
export interface ChatBookmark {
  id: string;
  chatId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}


/** Failure codes of memory:duplicateSession / window.lopster.duplicateChatSession. */
export type DuplicateChatSessionErrorCode = "missing_id" | "invalid_id" | "not_found" | "write_failed";


/** Result of duplicating a chat session: the fresh ChatSession, or a typed failure. */
export type DuplicateChatSessionResult =
  | { ok: true; session: ChatSession }
  | { ok: false; code: DuplicateChatSessionErrorCode; error: string };


export interface CompactChatRequest {
  messages: ChatRequestMessage[];
  modelId: string;
  rootPath?: string | null;
  sessionId?: string | null;
  keepRecent?: number;
}


export interface CompactChatResponse {
  compactedMessages: ChatRequestMessage[];
  tokensBefore: number;
  tokensAfter: number;
  removedCount: number;
  summary?: string | null;
}


export type EditorTabKind = "text" | "image" | "audio";


export interface EditorTab {
  id: string;
  name: string;
  path: string;
  language: string;
  content: string;
  dirty: boolean;
  kind?: EditorTabKind;
  mediaUrl?: string;
  mimeType?: string;
  size?: number;
}


export interface ProblemItem {
  filePath: string;
  fileName: string;
  line: number;
  column: number;
  message: string;
  severity: "error" | "warning";
}
