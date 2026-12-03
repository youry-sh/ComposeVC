import type { ChatRequestMessage } from "./runner-report-summary";
import type { ReasoningEffort } from "./web-search-config";


export interface MiniAgentExecutionRequest {
  runId: string;
  sessionId?: string | null;
  modelId: string;
  messages: ChatRequestMessage[];
  rootPath?: string | null;
  projectName?: string | null;
  panelId?: string | null;
  systemPromptAppend?: string;
  excludeToolNames?: string[];
  excludeAllTools?: boolean;
  systemPromptOnly?: boolean;
  reasoningEffort?: ReasoningEffort;
}


export interface CompactionInfo {
  tokensBefore: number;
  tokensAfter: number;
  removedCount: number;
}


export interface McpToolInfo {
  name: string;
  publicName: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}


export interface McpServer {
  id: string;
  name: string;
  title: string;
  description?: string;
  type: "local" | "remote";
  enabled: boolean;
  command?: string;
  args?: string[];
  cwd?: string;
  environment?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  timeout?: { startup?: number; request?: number };
  marketplace?: { registry?: string; name?: string; version?: string; repository?: string };
  envSpec?: Array<{ name: string; description?: string; required?: boolean; secret?: boolean }>;
  headerSpec?: Array<{ name: string; description?: string; required?: boolean; secret?: boolean }>;
  needsProjectPath?: boolean;
  status?: "connected" | "disconnected" | "disabled" | "error";
  tools?: McpToolInfo[];
  createdAt?: number;
  updatedAt?: number;
}


export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated?: boolean;
}
