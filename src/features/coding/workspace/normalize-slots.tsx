import { MainAgentMode, ProviderConfig, ReasoningEffort } from "../../../types";
import {
  DEFAULT_REASONING_EFFORT,
  normalizeReasoningEffortValue,
} from "../../../utils/reasoningEffort";
import { MULTIIDE_MAX_SLOTS, isAgentMode, DEFAULT_WORKSPACE_ID, MULTIIDE_STORAGE_KEY, MAX_ROWS } from "./switcher-hotkey";
import { readDiskState, defaultMultiIdeSlots, writeLayoutPatch, WORKSPACE_NAME_MAX } from "./empty-slot";
import type { MultiIdeSlotState, WorkspaceState } from "./switcher-hotkey";


/** Shared validation for both the legacy localStorage payload and disk state. */
function normalizeSlots(parsed: unknown): MultiIdeSlotState[] {
  if (!Array.isArray(parsed) || parsed.length === 0) return [];
  // A session belongs to exactly one panel. Older builds could save the same
  // session ID into two slots when they opened the same folder, so keep the
  // first owner and return the later panel(s) to an empty draft.
  const claimedSessionIds = new Set<string>();
  const usedIds = new Set<string>();
  const slots = parsed.slice(0, MULTIIDE_MAX_SLOTS).map((entry, index) => {
    const item = entry as Partial<MultiIdeSlotState> | undefined;
    let id = typeof item?.id === "string" && item.id ? item.id : `multi-${index + 1}`;
    while (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);
    const requestedSessionId = typeof item?.sessionId === "string" ? item.sessionId : null;
    const sessionId = requestedSessionId && !claimedSessionIds.has(requestedSessionId)
      ? requestedSessionId
      : null;
    if (sessionId) claimedSessionIds.add(sessionId);
    return {
      id,
      rootPath: typeof item?.rootPath === "string" ? item.rootPath : null,
      sessionId,
      selectedModelId: typeof item?.selectedModelId === "string" ? item.selectedModelId : null,
      agentMode: isAgentMode(item?.agentMode) ? item.agentMode : ("lopster" as MainAgentMode),
      reasoningEffort: normalizeReasoningEffortValue(item?.reasoningEffort),
      workspaceId:
        typeof item?.workspaceId === "string" && item.workspaceId
          ? item.workspaceId
          : DEFAULT_WORKSPACE_ID,
      skillsScout: item?.skillsScout === true || item?.skillScout === true,
    };
  });
  return slots;
}


export function loadMultiIdeSlots(): MultiIdeSlotState[] {
  const diskSlots = normalizeSlots(readDiskState()?.slots);
  if (diskSlots.length) return diskSlots;
  try {
    const raw = window.localStorage.getItem(MULTIIDE_STORAGE_KEY);
    if (!raw) return defaultMultiIdeSlots();
    const legacy = normalizeSlots(JSON.parse(raw) as unknown);
    if (legacy.length) return legacy;
  } catch {
    /* corrupt legacy payload → fresh default */
  }
  return defaultMultiIdeSlots();
}


export function saveMultiIdeSlots(slots: MultiIdeSlotState[]) {
  const payload = slots.map((s) => ({
    id: s.id,
    rootPath: s.rootPath,
    sessionId: s.sessionId,
    selectedModelId: s.selectedModelId,
    agentMode: s.agentMode,
    reasoningEffort: s.reasoningEffort,
    workspaceId: s.workspaceId,
    skillsScout: s.skillsScout === true,
  }));
  writeLayoutPatch({ slots: payload }, () => {
    try {
      window.localStorage.setItem(MULTIIDE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* ignore */
    }
  });
}


function folderName(path: string | null): string | null {
  if (!path) return null;
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : path;
}


function normalizeWorkspace(raw: unknown, index: number): WorkspaceState {
  const item = (raw ?? {}) as Partial<WorkspaceState>;
  return {
    id: typeof item.id === "string" && item.id ? item.id : `ws-${index + 1}`,
    name:
      typeof item.name === "string"
        ? item.name.replace(/\s+/g, " ").trim().slice(0, WORKSPACE_NAME_MAX)
        : "",
    activeId: typeof item.activeId === "string" ? item.activeId : null,
    openIds: Array.isArray(item.openIds)
      ? item.openIds
          .filter((x): x is string => typeof x === "string")
          .slice(0, MAX_ROWS)
      : [],
  };
}
export { normalizeSlots, folderName, normalizeWorkspace };
