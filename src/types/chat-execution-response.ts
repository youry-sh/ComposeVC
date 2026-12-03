import type { TurnStats, ChatImageAttachment } from "./file-node";
import type { AIProvider, ChatRequestMessage } from "./runner-report-summary";
import type { AIModel } from "./aimodel";
import type { MainAgentMode } from "./web-search-config";
import type { TokenUsage, CompactionInfo } from "./mini-agent-execution-request";


export interface ChatExecutionResponse {
  text: string;
  /** Set when the session's run was still alive: the message answered its open question or joined its inbox. */
  attached?: "answered" | "injected";
  /** Native chain of thought for the final answer (DeepSeek reasoning_content). */
  reasoning?: string;
  provider: AIProvider;
  model: AIModel;
  sessionId?: string;
  sessionTitle?: string;
  usage?: TokenUsage;
  /** Turn timing from the agent loop (ms). */
  stats?: {
    startedAt: number;
    totalMs: number;
    firstTokenMs: number | null;
    generationMs: number;
    modelMs: number;
    modelCalls: number;
    toolMs: number;
    toolCalls: number;
  };
  /** Full summary as saved on the final message. */
  runStats?: TurnStats;
  contextTokens?: number;
  contextLimit?: number;
  outputLimit?: number;
  /** Assistant-generated images from multimodal providers (data URLs / http). */
  images?: ChatImageAttachment[];
  compactedMessages?: ChatRequestMessage[];
  compactionInfo?: CompactionInfo;
  stopped?: boolean;
  agentMode?: MainAgentMode | string;
}


export interface TodoItem {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
  pinned: boolean;
  createdAt: number;
  completedAt?: number;
}
