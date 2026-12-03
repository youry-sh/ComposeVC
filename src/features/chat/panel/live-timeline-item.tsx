

export type LiveTimelineItem =
  | { kind: "text"; id: string; text: string }
  | { kind: "tool"; id: string; toolCallId: string };


/**
 * Live roots of every mounted ChatPanel (MultiIDE = up to 4).
 * Global insert/hotkeys resolve exactly ONE target: hover first, then focus.
 * Never fan-out to all columns.
 */
const chatPanelHotkeyRoots = new Map<string, HTMLElement>();


function resolveActiveChatPanelRoot(): HTMLElement | null {
  // Hover wins (side-button mouse / cursor over a column)
  for (const el of chatPanelHotkeyRoots.values()) {
    try {
      if (el?.matches?.(":hover")) return el;
    } catch {
      /* ignore */
    }
  }
  // Fallback: panel that contains the focused element (typing in composer)
  const active = document.activeElement;
  if (active) {
    for (const el of chatPanelHotkeyRoots.values()) {
      if (el && el.contains(active)) return el;
    }
  }
  // Single panel only (side chat) — if exactly one mounted, use it
  if (chatPanelHotkeyRoots.size === 1) {
    return chatPanelHotkeyRoots.values().next().value || null;
  }
  return null;
}
export { chatPanelHotkeyRoots, resolveActiveChatPanelRoot };
