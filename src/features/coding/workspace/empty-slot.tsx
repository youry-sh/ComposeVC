import { MainAgentMode, ProviderConfig, ReasoningEffort } from "../../../types";
import {
  DEFAULT_REASONING_EFFORT,
  normalizeReasoningEffortValue,
} from "../../../utils/reasoningEffort";
import { DEFAULT_WORKSPACE_ID } from "./switcher-hotkey";
import type { MultiIdeSlotState } from "./switcher-hotkey";


function emptySlot(id: string, workspaceId: string): MultiIdeSlotState {
  return {
    id,
    rootPath: null,
    sessionId: null,
    selectedModelId: null,
    agentMode: "lopster" as MainAgentMode,
    reasoningEffort: DEFAULT_REASONING_EFFORT,
    workspaceId,
    skillsScout: false,
  };
}


export function defaultMultiIdeSlots(): MultiIdeSlotState[] {
  return [emptySlot("multi-1", DEFAULT_WORKSPACE_ID)];
}


export const WORKSPACE_NAME_MAX = 48;


/** Read the disk-backed layout once (sync bridge keeps the existing
 *  synchronous state initializers). Null when the file is absent/unreadable. */
function readDiskState(): MultiIdeDiskState | null {
  try {
    const state = window.lopster?.multiIdeLoadStateSync?.();
    return state && typeof state === "object" ? state : null;
  } catch {
    return null;
  }
}


type LayoutPatch = {
  slots?: MultiIdeDiskSlot[];
  workspaces?: MultiIdeDiskWorkspace[];
  activeWorkspaceId?: string | null;
  ui?: MultiIdeDiskUi;
};


/** Which of the two side columns are folded away. Persisted with the layout. */
type ChatShellUi = { railCollapsed: boolean; asideCollapsed: boolean };


const DEFAULT_SHELL_UI: ChatShellUi = { railCollapsed: false, asideCollapsed: false };


function readShellUi(): ChatShellUi {
  const ui = readDiskState()?.ui;
  if (!ui || typeof ui !== "object") return DEFAULT_SHELL_UI;
  return {
    railCollapsed: ui.railCollapsed === true,
    asideCollapsed: ui.asideCollapsed === true,
  };
}


/** Folding is pure chrome — a missing bridge just leaves it in-memory for the session. */
function saveShellUi(ui: ChatShellUi) {
  writeLayoutPatch({ ui }, () => {});
}


/**
 * Disk is the source of truth. localStorage is only (a) read once to migrate a
 * pre-store layout and (b) a fallback when the bridge is unavailable (plain web
 * dev) or an IPC write fails — so a failed write can never lose the layout.
 */
function writeLayoutPatch(patch: LayoutPatch, fallback: () => void): void {
  const api = window.lopster;
  if (!api?.multiIdeSaveState) {
    fallback();
    return;
  }
  try {
    void Promise.resolve(api.multiIdeSaveState(patch))
      .then((result) => {
        if (!result || result.ok === false) fallback();
      })
      .catch(fallback);
  } catch {
    fallback();
  }
}


/** Synchronous write used on pagehide — async IPC would not land in time. */
function flushLayoutPatch(patch: LayoutPatch): boolean {
  const api = window.lopster;
  if (!api?.multiIdeSaveStateSync) return false;
  try {
    const result = api.multiIdeSaveStateSync(patch);
    return Boolean(result && result.ok);
  } catch {
    return false;
  }
}
export { emptySlot, readDiskState, DEFAULT_SHELL_UI, readShellUi, saveShellUi, writeLayoutPatch, flushLayoutPatch };
export type { LayoutPatch, ChatShellUi };
