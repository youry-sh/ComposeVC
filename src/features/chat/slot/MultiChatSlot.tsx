import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ChatPanel, { LiveTimelineItem } from "../panel/ChatPanel";
import type { SkillScoutView } from "../ui/SkillScoutBar";
import type { MemoryDigView } from "../ui/MemoryDigBar";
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
import {
  countMessagesTokens,
  countTokens,
  SYSTEM_PROMPT_OVERHEAD_ESTIMATE,
} from "../../../utils/tokenCount";
import {
  DEFAULT_REASONING_EFFORT,
  normalizeReasoningEffortValue,
} from "../../../utils/reasoningEffort";
import { CONTEXT_METRICS_EVENT } from "../../coding/StatusBar";
import { MultiChatSlot } from "./multi-chat-slot";
export default MultiChatSlot;
export type { MultiSlotPersist } from "./multi-slot-persist";
