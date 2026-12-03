import type { ChatRequestMessage } from "./runner-report-summary";
import type { ParallelSearchMode } from "./aimodel";
import type { TodoItem } from "./chat-execution-response";


export interface WebSearchConfig {
  jina_api_key: string;
  parallel_api_key: string;
  parallel_enabled: boolean;
  parallel_mode: ParallelSearchMode;
  urlscan_api_key: string;
  shodan_api_key: string;
  config_path?: string;
}


export interface WebSearchTestResult {
  ok: boolean;
  engine?: string;
  count?: number;
  ms?: number;
  error?: string;
}


export interface ProjectSearchResult {
  id: string;
  type: "file" | "content";
  name: string;
  path: string;
  relativePath: string;
  line: number;
  preview: string;
  score: number;
}


/** ComposeVC main agent mode. */
export type MainAgentMode = "lopster";


/**
 * Reasoning depth requested from a reasoning model.
 * "off" disables thinking, the rest are increasing depth (DeepSeek: low/high/max).
 */
export type ReasoningEffort = "off" | "low" | "high" | "max";


export interface ChatExecutionRequest {
  modelId: string;
  messages: ChatRequestMessage[];
  rootPath?: string | null;
  /** Where chat sessions are stored; defaults to rootPath. Lets a tab work in
   *  an isolated userData workspace while keeping the project's chat history. */
  sessionRoot?: string | null;
  projectName?: string | null;
  sessionId?: string | null;
  agentMode?: MainAgentMode;
  /** Per-panel effort chosen in the composer (DeepSeek today). */
  reasoningEffort?: ReasoningEffort;
  /**
   * Unfinished agent todos from a previous turn (e.g. after a failed generation).
   * Rehydrated into the agent todo tool so tasks survive crash/abort/retry.
   */
  seedTodos?: TodoItem[];
  /**
   * Extra system context supplied by a workspace.
   * Appended in front of the base system prompt, which stays authoritative.
   */
  systemPromptAppend?: string;
  /**
   * MultiIDE chat panel that issued the request. Project instructions isolated
   * to that panel replace the shared project instructions for this run.
   */
  panelId?: string | null;
  /**
   * Tool names this turn must not be offered to the model. Used by workspaces
   * that need a hard boundary (e.g. a planner may not inspect the project,
   * workers may not spawn agents or run tests).
   */
  excludeToolNames?: string[];
  /**
   * Skills lever of this chat's panel. `enabled:true` means: BEFORE the agent
   * loop starts, a background skill scout reads the whole installed library in
   * chunks, matches it against this turn's task, and hands the selected skills
   * to the agent, which then must load every one of them.
   */
  skillScout?: {
    enabled?: boolean;
  };
  /**
   * Memory lever of this chat. `enabled:true`: before the agent loop starts, the
   * memory digger searches the shared global memory and every chat transcript
   * for the configured minutes and the briefing is handed to the agent.
   */
  memoryDig?: {
    enabled?: boolean;
    /** This chat's dig timer, minutes (0.5–60, default 1). Also used by memory_search action=dig. */
    minutes?: number;
  };
  /**
   * «Компиляция» lever of this chat: compact the context when it reaches `tokens`
   * and keep the turn going, cycle after cycle.
   */
  compaction?: {
    enabled?: boolean;
    tokens?: number;
  };
  /** Studio workspace context (mode, full stylebook id, video settings, dev annotations). */
  studioContext?: Record<string, unknown>;
}
