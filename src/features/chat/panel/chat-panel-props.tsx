import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import SkillScoutBar, { type SkillScoutView } from "../ui/SkillScoutBar";
import MemoryDigBar, { type MemoryDigView } from "../ui/MemoryDigBar";
import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";
import type { LiveTimelineItem } from "./live-timeline-item";


interface ChatPanelProps {
  messages: ChatMessage[];
  thinking: boolean;
  toolActivity?: AgentToolProgress[];
  /** Images vision tools inspected during the current live turn. */
  liveVisionImages?: ChatImageAttachment[];
  assistantDrafts?: string[];
  /** Chronological live turn stream — text + tools in arrival order. */
  liveTimeline?: LiveTimelineItem[];
  /**
   * Ephemeral model think/reasoning while the turn is live.
   * Shown only during the response; never written into messages.
   */
  thinkingDraft?: string | null;
  messageQueue?: Array<{ id: string; content: string; images?: ChatImageAttachment[]; injecting?: boolean }>;
  onRemoveQueuedMessage?: (id: string) => void;
  /** Push a queued message into the running turn (only passed while a turn runs). */
  onInjectQueuedMessage?: (id: string) => void;
  onEditQueuedMessage?: (id: string, content: string) => void;
  onClearMessageQueue?: () => void;
  statusLabel?: string;
  usedTokens: number;
  contextLimit: number;
  compacting: boolean;
  compactionBanner: CompactionInfo | null;
  compactNotice: { text: string; tone: "info" | "error" } | null;
  onCompact: () => void;
  sessions: ChatSessionSummary[];
  activeSessionId?: string | null;
  runningSessionIds?: Record<string, boolean>;
  onNewChat: () => void;
  onCopySession: () => void;
  onPasteSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  /** Per-chat one-shot context mode (unique to this session). */
  oneShotEnabled?: boolean;
  onToggleOneShot?: () => void;
  /**
   * Skills lever of this panel (drawn in the pane corner, next to the row's
   * close control). Read-only here: the switch itself lives in the shell.
   */
  skillScoutEnabled?: boolean;
  /** Skills lever switch (shown in the chat levers modal when the shell owns one). */
  onToggleSkillScout?: () => void;
  /** Background skill scout of this panel: live scan progress + the ordered
      list it handed to the agent for this turn. */
  skillScout?: SkillScoutView | null;
  onDismissSkillScout?: () => void;
  /** Timed global-memory dig of this chat: live countdown + the briefing it handed over. */
  memoryDig?: MemoryDigView | null;
  onDismissMemoryDig?: () => void;
  /** «Память» lever (chat levers modal): each send first digs the global memory. */
  memoryLeverEnabled?: boolean;
  onToggleMemoryLever?: () => void;
  /** This chat's own dig timer (minutes). */
  memoryDigMinutes?: number;
  onChangeMemoryDigMinutes?: (minutes: number) => void;
  /** Ask before sending while the memory lever is on (switch lives in the levers modal). */
  confirmOnMemory?: boolean;
  onToggleConfirmOnMemory?: () => void;
  /** A held send waiting for the user's decision; set only while the memory lever is on. */
  pendingSendMemory?: { minutes: number } | null;
  onSendPendingWithMemory?: () => void;
  onSendPendingWithoutMemory?: () => void;
  /** Rejects the held send and hands its text back to the composer. */
  onDiscardPendingSend?: () => void;
  /** «Компиляция» lever: compact at this chat's threshold and keep working. */
  compactLeverEnabled?: boolean;
  onToggleCompactLever?: () => void;
  compactTokens?: number;
  onChangeCompactTokens?: (tokens: number) => void;
  /** Refresh session list when history modal opens */
  onRefreshSessions?: () => void;
  autoInsertEnabled: boolean;
  autoInsertMessages: string[];
  /** Per-message switches, aligned with autoInsertMessages (missing = on). */
  autoInsertMessageEnabled?: boolean[];
  onToggleAutoInsert: () => void;
  onToggleAutoInsertMessage?: (index: number) => void;
  onAddAutoInsertMessage: (text: string) => void;
  onRemoveAutoInsertMessage: (index: number) => void;
  agentTodos: TodoItem[];
  rootPath: string | null;
  /** Session/history root; defaults to rootPath. */
  sessionRoot?: string | null;
  providers: AIProvider[];
  models: AIModel[];
  selectedModelId?: string;
  /** Ghost-text prompt autocomplete (Settings → AI runtime). */
  /** Optional slot rendered at the top of the composer shell (used by Studio video controls & annotations). */
  composerTopSlot?: React.ReactNode;
  /** Optional strip tucked under the composer shell (workspace folder picker etc.). */
  composerBottomSlot?: React.ReactNode;
  /** Minimal Studio chat header (New + History only) and Studio thinking indicator. */
  studioVariant?: boolean;
  inlineHint?: { enabled: boolean; modelId?: string };
  onSelectModel: (modelId: string) => void;
  /** Reasoning depth for the active model (DeepSeek); hidden for other models. */
  reasoningEffort?: ReasoningEffort;
  onSelectReasoningEffort?: (effort: ReasoningEffort) => void;
  /** Send text and optional images (data URLs) together. Images-only is allowed. */
  onSend: (
    content: string,
    images?: ChatImageAttachment[],
    options?: { skipAutoInsert?: boolean }
  ) => void;
  onStop: () => void;
  /** MultiIDE: fill parent instead of fixed resizable width */
  fill?: boolean;
  /** MultiIDE column index (0-based) for empty watermark */
  slotIndex?: number;
  /** MultiIDE slot id — scopes isolated project instructions to this chat panel */
  panelId?: string | null;
  /** Optional empty-state banner (a workspace wordmark). */
  emptyLogo?: React.ReactNode;
  labels: {
    chat: string;
    askAnything: string;
    skillMentionTitle?: string;
    skillMentionEmpty?: string;
    skillMentionHint?: string;
    noConversationYet?: string;
    askAnythingToStart?: string;
    send: string;
    stop: string;
    thinking: string;
    selectModel: string;
    noModelsConfigured: string;
    searchModels?: string;
    noModelsFound?: string;
    contextUsage: string;
    compacting: string;
    clickToCompact: string;
    compactedBanner: string;
    newChat: string;
    oneShot: string;
  oneShotOn: string;
  oneShotOff: string;
  skillScout?: string;
  skillScoutOn?: string;
  skillScoutOff?: string;    chatHistory: string;
    noChatsYet: string;
    searchChats?: string;
    usedTools: string;
    tool: string;
    toolsPlural: string;
    queue: string;
    queueClear: string;
    queueWaiting: string;
    queueEdit: string;
    queueSave: string;
    queueCancel: string;
    queueCopy: string;
    retry: string;
    tools: string;
    autoInsert: string;
    autoInsertHint: string;
    autoInsertOn: string;
    autoInsertOff: string;
    autoInsertEmpty: string;
    autoInsertPlaceholder: string;
    autoInsertAdd: string;
    autoInsertSearch: string;
	    noResults: string;    agentTodo: string;
    agentTodoHint: string;
    agentTodoEmpty: string;
    instructions: string;
    instructionsHint: string;
    instructionsGlobal: string;
    instructionsProject: string;
    instructionsGlobalHint: string;
    instructionsProjectHint: string;
    instructionsProjectNoFolder: string;
    instructionsPlaceholder: string;
    instructionsSave: string;
	    instructionsSaved: string;
    instructionsPanel: string;
    instructionsPanelIsolation: string;
    instructionsPanelIsolationHint: string;
    instructionsPanelIsolationOn: string;
    instructionsPanelIsolated: string;
		  more?: string;
		    moreCount?: string;    collapse?: string;
    collapseUnits?: string;
    allUnitsCount?: string;
    msgsSavedTokens?: string;
    justNow?: string;
    minutesAgo?: string;
    hoursAgo?: string;
    daysAgo?: string;
    scrollToBottom?: string;
  };
}
export type { ChatPanelProps };
