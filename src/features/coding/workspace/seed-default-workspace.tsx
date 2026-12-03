import { MULTIIDE_ACTIVE_KEY, MULTIIDE_ROWS_KEY, DEFAULT_WORKSPACE_ID, MAX_ROWS, WORKSPACES_KEY, WORKSPACE_ACTIVE_KEY } from "./switcher-hotkey";
import { readDiskState } from "./empty-slot";
import { normalizeWorkspace } from "./normalize-slots";
import type { MultiIdeSlotState, WorkspaceState } from "./switcher-hotkey";


/** Legacy pre-workspace view state (active panel + open rows) seeds the default workspace,
 *  so existing chats land in workspace #1 and nothing is lost on upgrade. */
function seedDefaultWorkspace(slots: MultiIdeSlotState[]): {
  workspaces: WorkspaceState[];
  activeWorkspaceId: string;
} {
  const firstId = slots[0]?.id || "multi-1";
  let legacyActive: string | null = null;
  let legacyOpen: string[] = [];
  try {
    legacyActive = window.localStorage.getItem(MULTIIDE_ACTIVE_KEY);
    const rawRows = JSON.parse(window.localStorage.getItem(MULTIIDE_ROWS_KEY) || "null") as unknown;
    if (Array.isArray(rawRows)) legacyOpen = rawRows.filter((x): x is string => typeof x === "string");
  } catch {
    /* ignore */
  }
  const activeId =
    legacyActive && slots.some((s) => s.id === legacyActive) ? legacyActive : firstId;
  const openIds = (legacyOpen.length ? legacyOpen : [firstId]).filter((id) =>
    slots.some((s) => s.id === id)
  );
  return {
    workspaces: [
      {
        id: DEFAULT_WORKSPACE_ID,
        name: "",
        activeId,
        openIds: openIds.length ? openIds.slice(0, MAX_ROWS) : [firstId],
      },
    ],
    activeWorkspaceId: DEFAULT_WORKSPACE_ID,
  };
}


function uniqueWorkspaces(raw: unknown): WorkspaceState[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: WorkspaceState[] = [];
  raw.forEach((entry, index) => {
    const workspace = normalizeWorkspace(entry, index);
    if (!workspace.id || seen.has(workspace.id)) return;
    seen.add(workspace.id);
    out.push(workspace);
  });
  return out;
}


/** Every chat panel must belong to a rendered workspace, otherwise its chats are
 *  unreachable after a partial/corrupt store. */
function ensureWorkspaceCoverage(
  workspaces: WorkspaceState[],
  slots: MultiIdeSlotState[]
): WorkspaceState[] {
  const known = new Set(workspaces.map((workspace) => workspace.id));
  const missing = Array.from(
    new Set(slots.map((slot) => slot.workspaceId).filter((id) => Boolean(id) && !known.has(id)))
  );
  if (!missing.length) return workspaces;
  return [
    ...workspaces,
    ...missing.map((id) => {
      const own = slots.filter((slot) => slot.workspaceId === id);
      return {
        id,
        name: "",
        activeId: own[0]?.id ?? null,
        openIds: own.slice(0, MAX_ROWS).map((slot) => slot.id),
      };
    }),
  ];
}


function pickActiveWorkspaceId(
  requested: string | null | undefined,
  workspaces: WorkspaceState[]
): string {
  return requested && workspaces.some((workspace) => workspace.id === requested)
    ? requested
    : workspaces[0].id;
}


/** Workspace store + active id — disk first, legacy localStorage only to migrate. */
export function loadWorkspaceState(slots: MultiIdeSlotState[]): {
  workspaces: WorkspaceState[];
  activeWorkspaceId: string;
} {
  const disk = readDiskState();
  const diskWorkspaces = uniqueWorkspaces(disk?.workspaces);
  if (diskWorkspaces.length) {
    const workspaces = ensureWorkspaceCoverage(diskWorkspaces, slots);
    return {
      workspaces,
      activeWorkspaceId: pickActiveWorkspaceId(disk?.activeWorkspaceId, workspaces),
    };
  }
  try {
    const raw = JSON.parse(window.localStorage.getItem(WORKSPACES_KEY) || "null") as unknown;
    const rawActive = window.localStorage.getItem(WORKSPACE_ACTIVE_KEY);
    const legacyWorkspaces = uniqueWorkspaces(raw);
    if (legacyWorkspaces.length) {
      const workspaces = ensureWorkspaceCoverage(legacyWorkspaces, slots);
      return {
        workspaces,
        activeWorkspaceId: pickActiveWorkspaceId(rawActive, workspaces),
      };
    }
  } catch {
    /* fall through to a fresh default workspace */
  }
  return seedDefaultWorkspace(slots);
}
export { seedDefaultWorkspace, uniqueWorkspaces, ensureWorkspaceCoverage, pickActiveWorkspaceId };
