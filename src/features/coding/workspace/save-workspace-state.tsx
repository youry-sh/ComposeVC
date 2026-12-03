import { WORKSPACES_KEY, WORKSPACE_ACTIVE_KEY } from "./switcher-hotkey";
import { writeLayoutPatch, flushLayoutPatch } from "./empty-slot";
import type { WorkspaceState } from "./switcher-hotkey";
import type { ChatShellUi } from "./empty-slot";


export function saveWorkspaceState(workspaces: WorkspaceState[], activeWorkspaceId: string) {
  const payload = workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    activeId: workspace.activeId,
    openIds: workspace.openIds,
  }));
  writeLayoutPatch({ workspaces: payload, activeWorkspaceId }, () => {
    try {
      window.localStorage.setItem(
        WORKSPACES_KEY,
        JSON.stringify(
          payload.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            activeId: workspace.activeId,
            openIds: workspace.openIds,
          }))
        )
      );
      window.localStorage.setItem(WORKSPACE_ACTIVE_KEY, activeWorkspaceId);
    } catch {
      /* ignore */
    }
  });
}


/** Synchronous flush for pagehide — guarantees a fresh rename is on disk. */
export function flushWorkspaceState(
  workspaces: WorkspaceState[],
  activeWorkspaceId: string,
  ui?: ChatShellUi
): boolean {
  return flushLayoutPatch({
    workspaces: workspaces.map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
      activeId: workspace.activeId,
      openIds: workspace.openIds,
    })),
    activeWorkspaceId,
    ...(ui ? { ui } : {}),
  });
}


/** Live per-panel status pushed up by MultiChatSlot. */
type SlotStatus = { running: boolean; sessionCount: number };


const SLOT_DRAG = "application/x-composevc-slot";


function hasSlotDrag(data: DataTransfer): boolean {
  return Array.from(data.types).includes(SLOT_DRAG);
}


/**
 * Every workspace row in the rail is underlined by its own soft hue, so the
 * list (Workspace-1, Workspace-2, …) is scannable at a glance. Hues walk the
 * colour wheel by the golden angle, so the sequence reads as random yet two
 * neighbouring workspaces are always ~137° apart — never the same colour.
 * Pure function of the row position: no state, no timers, no flicker.
 */
function workspaceAccent(index: number): string {
  const hue = Math.round((index * 137.508 + 210) % 360);
  return `hsl(${hue} 68% 62%)`;
}
export { SLOT_DRAG, hasSlotDrag, workspaceAccent };
export type { SlotStatus };
