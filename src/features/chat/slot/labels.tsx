import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ChatPanel, { LiveTimelineItem } from "../panel/ChatPanel";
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
import type { MultiSlotPersist } from "./multi-slot-persist";


type Labels = React.ComponentProps<typeof ChatPanel>["labels"] & {
  selectModel: string;
  retrying: string;
  nothingToCompact: string;
  compactFailed: string;
  selectWorkspaceFolder?: string;
  selectFolder?: string;
  aiRequestFailed?: string;
  agentFinished?: string;
  slotN?: string;
  noFolderOpened?: string;
};


interface MultiChatSlotProps {
  slotId: string;
  rootPath: string | null;
  /** Session/history root; defaults to rootPath. Keeps project history when the
   *  working root is an isolated userData workspace. */
  sessionRoot?: string | null;
  sessionId: string | null;
  selectedModelId: string | null;
  agentMode: MainAgentMode;
  /** Per-panel reasoning effort (DeepSeek), persisted with the panel. */
  reasoningEffort?: ReasoningEffort;
  onPersist: (next: MultiSlotPersist) => void;
  /** Live panel status for the shell rail: streaming state + chat count. */
  onStatusChange?: (slotId: string, status: { running: boolean; sessionCount: number }) => void;
  providerConfig: ProviderConfig;
  labels: Labels;
  index: number;
  focused?: boolean;
  /** Optional empty-state banner (a workspace wordmark). */
  emptyLogo?: React.ReactNode;
  /** Isolated app workspace: the T-slot folder label is shown but cannot open a directory picker. */
  folderLocked?: boolean;
  /** Master lever from the shell rail: default for chats without their own flag. */
  skillsScout: boolean;
  /** Skills lever switch, shown in this chat's levers modal (only where the shell owns one). */
  onToggleSkillsScout?: () => void;
  /** Hide default T-slot header (used when embedded inside Studio right panel). */
  hideHeader?: boolean;
  /** Extra UI rendered inside the ChatPanel composer (e.g. Video Studio controls). */
  composerTopSlot?: React.ReactNode;
  /** Minimal Studio chat header & cinematic thinking indicator. */
  studioVariant?: boolean;
  /** Dynamic fields merged into window.lopster.sendChatRequest payload. */
  getExtraChatRequestFields?: () => Record<string, unknown>;
  /** Called right after a user message is dispatched. */
  onAfterSend?: () => void;
}


function projectNameFromPath(path: string | null, emptyLabel = "No folder"): string {
  if (!path) return emptyLabel;
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}


/** Serialize a tool result back into the transcript string form used on disk. */
function serializeToolResultContent(step: AgentToolProgress): string {
  if (step.ok === false) {
    if (typeof step.result === "string") {
      return step.result.startsWith("Error:") ? step.result : `Error: ${step.result}`;
    }
    if (step.error) return `Error: ${step.error}`;
    try {
      return `Error: ${JSON.stringify(step.result ?? "failed")}`;
    } catch {
      return "Error: failed";
    }
  }
  if (typeof step.result === "string") return step.result;
  if (step.result == null) return "";
  try {
    return JSON.stringify(step.result);
  } catch {
    return String(step.result);
  }
}


export { projectNameFromPath, serializeToolResultContent };
export type { Labels, MultiChatSlotProps };
