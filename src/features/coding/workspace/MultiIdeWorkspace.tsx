import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MultiChatSlot, { MultiSlotPersist } from "../../chat/slot/MultiChatSlot";
import ChatAside from "../../chat/ui/ChatAside";
import ChatSwitcherModal from "../../chat/ui/ChatSwitcherModal";
import GitBadge from "../GitBadge";
import ThinkingIndicator from "../../chat/ui/ThinkingIndicator";
import { MainAgentMode, ProviderConfig, ReasoningEffort } from "../../../types";
import {
  CHAT_NOTES_EVENT,
  ChatNote,
  chatNoteKey,
  chatNoteTint,
  readChatNotes,
} from "../../../utils/chatNotes";
import { HotkeyDefinition, matchesHotkey } from "../../../utils/hotkeys";
import {
  DEFAULT_REASONING_EFFORT,
  normalizeReasoningEffortValue,
} from "../../../utils/reasoningEffort";
import { setTabActivity } from "../../../utils/tabActivity";
import { ChevronLeft, ChevronRight, ChevronsLeft, LayoutGrid, Pencil, Plus, X } from "lucide-react";
import "../../chat/ui/chatRailTree.css";
import "./codingRedesign.css";
import { MultiIdeWorkspace } from "./multi-ide-workspace";
export default MultiIdeWorkspace;
export { MULTIIDE_STORAGE_KEY, MULTIIDE_ACTIVE_KEY, MULTIIDE_CHATS_PER_WORKSPACE, MULTIIDE_MAX_SLOTS, DEFAULT_WORKSPACE_ID, WORKSPACES_KEY, WORKSPACE_ACTIVE_KEY } from "./switcher-hotkey";
export { defaultMultiIdeSlots, WORKSPACE_NAME_MAX } from "./empty-slot";
export { loadMultiIdeSlots, saveMultiIdeSlots } from "./normalize-slots";
export { loadWorkspaceState } from "./seed-default-workspace";
export { saveWorkspaceState, flushWorkspaceState } from "./save-workspace-state";
export type { MultiIdeSlotState, WorkspaceState } from "./switcher-hotkey";
