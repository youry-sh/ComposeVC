import type { AIProvider } from "./runner-report-summary";


export interface AIModel {
  id: string;
  name: string;
  providerId: string;
  contextLimit: number;
  outputLimit?: number;
}


export type TokenCountingMode = "provider" | "auto";


export interface AiRuntimeConfig {
  agentCompletionNotifications: boolean;
  /** Legacy field retained for config migration; runtime resolves this per model. */
  maxContextTokens?: number;
  /** Legacy field retained for config migration; runtime compacts automatically at 80%. */
  autoCompactTokens?: number;
  /** Cloudflare account id for generate_image. */
  cloudflareAccountId?: string;
  /** Cloudflare API token for Workers AI image generation. */
  cloudflareApiToken?: string;
  /** Inline ghost-text autocomplete in the chat composer (Tab inserts it). */
  inlineHintEnabled?: boolean;
  /** Model used for composer autocomplete. Empty = selected chat model. */
  inlineHintModelId?: string;
  /** Dedicated vision model for the `vision` tool. Empty = active chat model. */
  visionModelId?: string;
}


export interface ProviderConfig {
  providers: AIProvider[];
  models: AIModel[];
  selectedModelId?: string;
  tokenCountingMode?: TokenCountingMode;
  aiRuntime?: AiRuntimeConfig;
}


/** <userData>/global-memory/settings.json */
export interface GlobalMemorySettings {
  /** Legacy global timer — dig minutes are now set per chat in the chat levers modal. */
  digMinutes?: number;
  /** Model of the memory digger; empty = the chat's model. */
  modelId: string;
  /** Automatic per-turn journal entry. */
  autoJournal: boolean;
  /** Hold every send above the composer while the chat's memory lever is on; a chat may override. */
  confirmOnMemory: boolean;
}


export interface GlobalMemoryGraphNode {
  id: string;
  label: string;
  type: "root" | "section" | "folder" | "chunk" | "chat" | "tag";
  parent: string | null;
  weight: number;
  kind?: string;
  kinds?: Record<string, number>;
  first?: string | null;
  last?: string | null;
}



export interface GlobalMemoryGraph {
  generatedAt: number;
  nodes: GlobalMemoryGraphNode[];
  links: Array<{ a: string; b: string; type: "chat" | "tag" }>;
}


export interface GlobalMemoryStats {
  root: string;
  files: number;
  bytes: number;
  journalEntries: number;
  chats: number;
  chatBytes: number;
}


export type ParallelSearchMode = "turbo" | "fast" | "basic" | "advanced";
