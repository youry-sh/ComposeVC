import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MultiChatSlot, { MultiSlotPersist } from "../../chat/slot/MultiChatSlot";
import { MainAgentMode, ProviderConfig, ReasoningEffort } from "../../../types";
import { HotkeyDefinition, matchesHotkey } from "../../../utils/hotkeys";

/** Ctrl+H (Cmd+H on macOS) — the chat switcher, matched by physical key. */
const SWITCHER_HOTKEY: HotkeyDefinition = { code: "KeyH", modifiers: ["mod"] };

/** Ctrl+B folds the chat rail away; Ctrl+Shift+B does the same for the aside. */
const RAIL_HOTKEY: HotkeyDefinition = { code: "KeyB", modifiers: ["mod"] };

const ASIDE_HOTKEY: HotkeyDefinition = { code: "KeyB", modifiers: ["mod", "shift"] };


/**
 * Single centred chat panel + a left rail of chat panels.
 *
 * Every panel stays MOUNTED for the whole session — switching only toggles
 * visibility. A running request therefore keeps streaming in the background
 * and its progress is intact when you come back to it.
 */
export const MULTIIDE_STORAGE_KEY = "lopster-multiide-slots";

export const MULTIIDE_ACTIVE_KEY = "lopster-multiide-active";

const MULTIIDE_ROWS_KEY = "lopster-multiide-rows";

/** Workspace ceiling — Alt+1…4 jump straight to these slots of the rail. */
/** Chats allowed inside ONE workspace (each workspace has its own budget). */
export const MULTIIDE_CHATS_PER_WORKSPACE = 8;

/** Global hard ceiling — every workspace filled to the brim (each panel holds a live session). */
export const MULTIIDE_MAX_SLOTS = Number.MAX_SAFE_INTEGER;

/** Fixed id of the default workspace — pre-workspace chats attach here on migration. */
export const DEFAULT_WORKSPACE_ID = "ws-default";

export const WORKSPACES_KEY = "lopster-multiide-workspaces";

export const WORKSPACE_ACTIVE_KEY = "lopster-multiide-workspace-active";

/** Single centred chat panel at a time (other chats stay mounted in background). */
const MAX_ROWS = 1;


export type MultiIdeSlotState = {
  id: string;
  rootPath: string | null;
  sessionId: string | null;
  /** Per-panel model — independent of global settings */
  selectedModelId: string | null;
  /** Per-panel agent mode (ComposeVC: "lopster"). */
  agentMode: MainAgentMode;
  /** Per-panel reasoning effort (DeepSeek): off | low | high | max */
  reasoningEffort: ReasoningEffort;
  /** Which workspace this chat panel belongs to. */
  workspaceId: string;
  /** Per-chat pre-turn skill scout: background skill search before the turn. */
  skillsScout: boolean;
  /** @deprecated persisted alias of skillsScout; accepted on load only. */
  skillScout?: boolean;
};


/** A named group of chat panels. Per-workspace view state (active panel + open rows)
 *  lives here so switching workspaces restores exactly what the user left behind. */
export type WorkspaceState = {
  id: string;
  /** User-visible name. "" → the rail falls back to "Workspace N". */
  name: string;
  activeId: string | null;
  openIds: string[];
};


type ChatLabels = React.ComponentProps<typeof MultiChatSlot>["labels"];


interface MultiIdeWorkspaceProps {
  providerConfig: ProviderConfig;
  labels: ChatLabels & {
    workspaces: string;
    newWorkspace: string;
    workspace: string;
    workspaceWorking: string;
    workspaceDone: string;
    deleteWorkspace: string;
  };
  slots: MultiIdeSlotState[];
  onSlotsChange: React.Dispatch<React.SetStateAction<MultiIdeSlotState[]>>;
  /** Jump to the Runner workspace from the aside table. */
  onOpenRunners?: () => void;
  /** Bring the MultiIDE panel to the front (used by the Alt+1…4 workspace hotkeys). */
  onRequestFocus?: () => void;
}


function isAgentMode(value: unknown): value is MainAgentMode {
  // Legacy "planner" / "lab-in" / "fortani" fall through to the default "lopster".
  return value === "lopster";
}
export { SWITCHER_HOTKEY, RAIL_HOTKEY, ASIDE_HOTKEY, MULTIIDE_ROWS_KEY, MAX_ROWS, isAgentMode };
export type { ChatLabels, MultiIdeWorkspaceProps };
