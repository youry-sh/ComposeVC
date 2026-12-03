import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MultiChatSlot, { MultiSlotPersist } from "../../chat/slot/MultiChatSlot";
import ChatAside from "../../chat/ui/ChatAside";
import ChatSwitcherModal from "../../chat/ui/ChatSwitcherModal";
import GitBadge from "../GitBadge";
import ThinkingIndicator from "../../chat/ui/ThinkingIndicator";
import StarFieldBackdrop from "../../hub/StarFieldBackdrop";
import {
  CHAT_NOTES_EVENT,
  ChatNote,
  chatNoteKey,
  chatNoteTint,
  readChatNotes,
} from "../../../utils/chatNotes";
import { HotkeyDefinition, matchesHotkey } from "../../../utils/hotkeys";
import { setTabActivity } from "../../../utils/tabActivity";
import { ChevronLeft, ChevronRight, ChevronsLeft, LayoutGrid, Pencil, Plus, X } from "lucide-react";
import { SWITCHER_HOTKEY, ASIDE_HOTKEY, RAIL_HOTKEY, MAX_ROWS, MULTIIDE_CHATS_PER_WORKSPACE, MULTIIDE_MAX_SLOTS } from "./switcher-hotkey";
import { readShellUi, saveShellUi, WORKSPACE_NAME_MAX, emptySlot } from "./empty-slot";
import { folderName } from "./normalize-slots";
import { loadWorkspaceState } from "./seed-default-workspace";
import { saveWorkspaceState, flushWorkspaceState, workspaceAccent, SLOT_DRAG, hasSlotDrag } from "./save-workspace-state";
import type { MultiIdeWorkspaceProps, WorkspaceState } from "./switcher-hotkey";
import type { ChatShellUi } from "./empty-slot";
import type { SlotStatus } from "./save-workspace-state";


const MultiIdeWorkspace: React.FC<MultiIdeWorkspaceProps> = ({
  providerConfig,
  labels,
  slots,
  onSlotsChange,
  onOpenRunners,
  onRequestFocus,
}) => {
  const [workspaceState, setWorkspaceState] = useState(() => loadWorkspaceState(slots));
  /** Folded side columns — restored from disk, saved on every toggle. */
  const [shellUi, setShellUi] = useState<ChatShellUi>(readShellUi);
  const workspaces = workspaceState.workspaces;
  const activeWorkspaceId = workspaceState.activeWorkspaceId;
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0];
  const activeId = activeWorkspace?.activeId ?? null;
  const openIds = activeWorkspace?.openIds ?? [];
  /** slotId → live status reported by the panel (streaming + chat count). */
  const [statusBySlot, setStatusBySlot] = useState<Record<string, SlotStatus>>({});
  /** Hand-written chat notes, keyed the same way the chat header keys them —
   *  the rail shows the line so a row says what the chat is about. */
  const [chatNotes, setChatNotes] = useState<Record<string, ChatNote>>(readChatNotes);
  /** Ctrl+H list — the only way to switch panels while the dock covers the rail. */
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const seqRef = useRef(0);
  /** Rail list element — keeps the active chat in view while the window pages. */
  const railListRef = useRef<HTMLDivElement>(null);
  /** Direction of the last window turn (0 = none) — drives the pane slide. */
  const [turn, setTurn] = useState<0 | 1 | -1>(0);
  const turnTimer = useRef<number | null>(null);
  /** Inline workspace rename: which workspace is being edited + its draft. */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameCancelRef = useRef(false);
  /** Latest persisted state for the sync pagehide flush. */
  const workspacesRef = useRef(workspaces);
  const activeWorkspaceIdRef = useRef(activeWorkspaceId);
  const shellUiRef = useRef(shellUi);
  workspacesRef.current = workspaces;
  activeWorkspaceIdRef.current = activeWorkspaceId;
  shellUiRef.current = shellUi;

  /* A note is written by whichever panel owns the chat, so the rail cannot read
     it from props: it re-reads the shared store on every broadcast (and on a
     second window's `storage` event) and keeps the rows in sync. */
  useEffect(() => {
    const sync = () => setChatNotes(readChatNotes());
    window.addEventListener(CHAT_NOTES_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHAT_NOTES_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const toggleRail = useCallback(() => {
    const next = { ...shellUiRef.current, railCollapsed: !shellUiRef.current.railCollapsed };
    setShellUi(next);
    saveShellUi(next);
  }, []);

  const toggleAside = useCallback(() => {
    const next = { ...shellUiRef.current, asideCollapsed: !shellUiRef.current.asideCollapsed };
    setShellUi(next);
    saveShellUi(next);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (matchesHotkey(event, SWITCHER_HOTKEY)) {
        event.preventDefault();
        setSwitcherOpen((prev) => !prev);
        return;
      }
      // Shift is required for the aside, so test it before the plain rail stroke.
      if (matchesHotkey(event, ASIDE_HOTKEY)) {
        event.preventDefault();
        toggleAside();
        return;
      }
      if (matchesHotkey(event, RAIL_HOTKEY)) {
        event.preventDefault();
        toggleRail();
      }
    };
    window.addEventListener("keydown", onKey);
    // Same stroke from inside a <webview>: the guest owns the keyboard there,
    // so the main process forwards it (see installPackagedWindowHardening).
    const unsub = window.lopster?.onOpenChatSwitcher?.(() => setSwitcherOpen((prev) => !prev));
    return () => {
      window.removeEventListener("keydown", onKey);
      unsub?.();
    };
  }, [toggleAside, toggleRail]);

  // Slots belonging to the active workspace — the rail only shows these.
  const activeWorkspaceSlots = useMemo(
    () => slots.filter((s) => s.workspaceId === activeWorkspaceId),
    [slots, activeWorkspaceId]
  );

  // Update the active workspace's view state (active panel + open rows) immutably.
  const patchActiveWorkspace = useCallback((patch: Partial<WorkspaceState>) => {
    setWorkspaceState((prev) => ({
      ...prev,
      workspaces: prev.workspaces.map((w) =>
        w.id === prev.activeWorkspaceId ? { ...w, ...patch } : w
      ),
    }));
  }, []);

  // Keep the active panel valid when the workspace loses a panel (or on first load).
  useEffect(() => {
    if (activeWorkspaceSlots.length && !activeWorkspaceSlots.some((s) => s.id === activeId)) {
      patchActiveWorkspace({ activeId: activeWorkspaceSlots[0].id });
    }
  }, [activeWorkspaceSlots, activeId, patchActiveWorkspace]);

  // Keep open rows valid (and never empty while the workspace has slots).
  useEffect(() => {
    const valid = openIds
      .filter((id) => activeWorkspaceSlots.some((s) => s.id === id))
      .slice(0, MAX_ROWS);
    const next = valid.length
      ? valid
      : [activeWorkspaceSlots[0]?.id].filter((id): id is string => Boolean(id));
    if (next.length !== openIds.length || next.some((id, i) => id !== openIds[i])) {
      patchActiveWorkspace({ openIds: next });
    }
  }, [activeWorkspaceSlots, openIds, patchActiveWorkspace]);

  /** Play the pane slide for one window turn; repeated presses restart it. */
  const flashTurn = useCallback((direction: 1 | -1) => {
    setTurn(direction);
    if (turnTimer.current !== null) window.clearTimeout(turnTimer.current);
    turnTimer.current = window.setTimeout(() => {
      turnTimer.current = null;
      setTurn(0);
    }, 190);
  }, []);

  /**
   * Sliding window over this workspace's chats.
   *
   * `openIds` is a window of at most MAX_ROWS rows, while the workspace itself
   * may hold more chats (up to MULTIIDE_CHATS_PER_WORKSPACE) — so the window
   * MOVES instead of growing. Bringing an off-screen chat in keeps the rows
   * contiguous in rail order and parks the target on the edge we travel
   * towards: pressing → again therefore pages through the second half instead
   * of bouncing around, and a chat that was already visible stays visible.
   */
  const revealSlot = useCallback(
    (id: string, direction: 1 | -1): string[] => {
      const order = activeWorkspaceSlots.map((slot) => slot.id);
      if (openIds.includes(id) || !order.includes(id)) return openIds;
      const size = Math.min(MAX_ROWS, order.length);
      const index = order.indexOf(id);
      const start = Math.max(0, Math.min(direction > 0 ? index - (size - 1) : index, order.length - size));
      return order.slice(start, start + size);
    },
    [activeWorkspaceSlots, openIds]
  );

  /** Next / previous chat of this workspace — wraps around, animates only when the window turns. */
  const stepChat = useCallback(
    (direction: 1 | -1) => {
      const order = activeWorkspaceSlots.map((slot) => slot.id);
      if (order.length < 2) return false;
      const current = Math.max(0, order.indexOf(activeId ?? order[0]));
      const nextId = order[(current + direction + order.length) % order.length];
      const nextOpenIds = revealSlot(nextId, direction);
      const rotated =
        nextOpenIds.length !== openIds.length || nextOpenIds.some((id, i) => id !== openIds[i]);
      patchActiveWorkspace({ activeId: nextId, openIds: nextOpenIds });
      if (rotated) flashTurn(direction);
      return true;
    },
    [activeId, activeWorkspaceSlots, openIds, patchActiveWorkspace, revealSlot, flashTurn]
  );

  // A pending slide must not fire after the shell is gone.
  useEffect(
    () => () => {
      if (turnTimer.current !== null) window.clearTimeout(turnTimer.current);
    },
    []
  );

  /**
   * ← / → page through the chats of the current workspace. The handler steps
   * aside while typing, while a modal is open, or when another handler already
   * consumed the key (the image lightbox and the chat input keep their own
   * arrow behaviour), so nothing steals typing keystrokes.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (switcherOpen) return;
      const element = event.target instanceof HTMLElement ? event.target : null;
      if (element) {
        const tag = element.tagName;
        if (element.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')?.getClientRects().length) return;
      if (stepChat(event.key === "ArrowRight" ? 1 : -1)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepChat, switcherOpen]);

  // The rail follows the stage: paging to an off-screen chat scrolls it into view.
  useEffect(() => {
    const list = railListRef.current;
    if (!list || !activeId) return;
    for (const child of Array.from(list.children)) {
      const item = child as HTMLElement;
      if (item.dataset.slotId === activeId) {
        item.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  }, [activeId, openIds]);

  // Persist workspace store + active id (activeId/openIds now live inside each workspace).
  useEffect(() => {
    saveWorkspaceState(workspaces, activeWorkspaceId);
  }, [workspaces, activeWorkspaceId]);

  // A rename must survive even an instant quit / reload: flush synchronously when
  // the window goes away instead of relying on an async IPC round-trip.
  useEffect(() => {
    const flush = () => {
      flushWorkspaceState(workspacesRef.current, activeWorkspaceIdRef.current, shellUiRef.current);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  /** Rail label — custom name, else the numbered default. */
  const workspaceLabel = useCallback(
    (workspace: WorkspaceState, index: number) =>
      (workspace.name || "").trim() || `${labels.workspace} ${index + 1}`,
    [labels.workspace]
  );

  useEffect(() => {
    if (!renamingId) return;
    const input = renameInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [renamingId]);

  const beginRename = useCallback(
    (workspace: WorkspaceState, index: number) => {
      setRenameDraft(workspaceLabel(workspace, index));
      renameCancelRef.current = false;
      setRenamingId(workspace.id);
    },
    [workspaceLabel]
  );

  /** Enter / blur: keep a custom name; empty (or the default label) → default. */
  const commitRename = useCallback(
    (workspaceId: string) => {
      const index = workspaces.findIndex((workspace) => workspace.id === workspaceId);
      if (index < 0) {
        setRenamingId(null);
        return;
      }
      const fallbackName = `${labels.workspace} ${index + 1}`;
      const value = renameDraft.replace(/\s+/g, " ").trim().slice(0, WORKSPACE_NAME_MAX);
      const name = value === fallbackName ? "" : value;
      const nextWorkspaces = workspaces.map((workspace) =>
        workspace.id === workspaceId ? { ...workspace, name } : workspace
      );
      setWorkspaceState((prev) => ({ ...prev, workspaces: nextWorkspaces }));
      saveWorkspaceState(nextWorkspaces, activeWorkspaceId);
      setRenamingId(null);
    },
    [activeWorkspaceId, labels.workspace, renameDraft, workspaces]
  );

  const cancelRename = useCallback(() => {
    renameCancelRef.current = true;
    setRenamingId(null);
  }, []);

  const handleRenameKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>, workspaceId: string) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        commitRename(workspaceId);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelRename();
        return;
      }
      if (event.key === " ") event.stopPropagation();
    },
    [cancelRename, commitRename]
  );

  /** Rail click: show that chat in the stage. An off-screen chat pages in — it never kicks out a visible row. */
  const focusSlot = useCallback(
    (id: string) => {
      if (openIds.includes(id)) {
        patchActiveWorkspace({ activeId: id });
        return;
      }
      const order = activeWorkspaceSlots.map((slot) => slot.id);
      const first = openIds.length ? order.indexOf(openIds[0]) : -1;
      const index = order.indexOf(id);
      // Travel towards the side the chat lives on: earlier chats enter on the left.
      const direction: 1 | -1 = first < 0 || index >= first ? 1 : -1;
      const nextOpenIds = revealSlot(id, direction);
      const rotated =
        nextOpenIds.length !== openIds.length || nextOpenIds.some((row, i) => row !== openIds[i]);
      patchActiveWorkspace({ activeId: id, openIds: nextOpenIds.length ? nextOpenIds : [id] });
      // A click and a keystroke must feel identical.
      if (rotated) flashTurn(direction);
    },
    [activeWorkspaceSlots, openIds, patchActiveWorkspace, revealSlot, flashTurn]
  );

  /** Drop a rail chat onto the centre. A free row is added; the third drop replaces the row under the cursor. */
  const placeSlot = useCallback((dragged: string, targetId: string | null) => {
    if (!activeWorkspaceSlots.some((s) => s.id === dragged)) return;
    const prev = openIds;
    let nextOpenIds: string[] = prev;
    const from = prev.indexOf(dragged);
    if (targetId && from >= 0 && dragged !== targetId && prev.includes(targetId)) {
      const next = prev.slice();
      const to = next.indexOf(targetId);
      const held = next[from];
      next[from] = next[to];
      next[to] = held;
      nextOpenIds = next;
    } else if (from >= 0) {
      nextOpenIds = prev;
    } else if (!targetId || !prev.includes(targetId)) {
      nextOpenIds = prev.length >= MAX_ROWS ? prev : [...prev, dragged];
    } else if (prev.length < MAX_ROWS) {
      const next = prev.slice();
      next.splice(prev.indexOf(targetId) + 1, 0, dragged);
      nextOpenIds = next;
    } else {
      nextOpenIds = prev.map((id) => (id === targetId ? dragged : id));
    }
    patchActiveWorkspace({ activeId: dragged, openIds: nextOpenIds });
    setDropOn(null);
  }, [activeWorkspaceSlots, openIds, patchActiveWorkspace]);

  const unpinSlot = useCallback((id: string) => {
    const prev = openIds;
    if (prev.length <= 1) return;
    patchActiveWorkspace({ openIds: prev.filter((item) => item !== id) });
  }, [openIds, patchActiveWorkspace]);

  const handlePersist = useCallback(
    (next: MultiSlotPersist) => {
      onSlotsChange((prev) => {
        let changed = false;
        const updated = prev.map((slot) => {
          if (slot.id !== next.id) return slot;
          if (
            slot.rootPath === next.rootPath &&
            slot.sessionId === next.sessionId &&
            slot.selectedModelId === next.selectedModelId &&
            slot.agentMode === next.agentMode &&
            slot.reasoningEffort === next.reasoningEffort
          ) {
            return slot;
          }
          changed = true;
          return {
            ...slot,
            rootPath: next.rootPath,
            sessionId: next.sessionId,
            selectedModelId: next.selectedModelId,
            agentMode: next.agentMode,
            reasoningEffort: next.reasoningEffort,
          };
        });
        return changed ? updated : prev;
      });
    },
    [onSlotsChange]
  );

  const handleStatusChange = useCallback((slotId: string, next: SlotStatus) => {
    setStatusBySlot((prev) => {
      const current = prev[slotId];
      if (current && current.running === next.running && current.sessionCount === next.sessionCount) {
        return prev;
      }
      return { ...prev, [slotId]: next };
    });
  }, []);

  const toggleSkillsScout = useCallback(
    (slotId: string) => {
      onSlotsChange((prev) =>
        prev.map((slot) =>
          slot.id === slotId ? { ...slot, skillsScout: !slot.skillsScout } : slot
        )
      );
    },
    [onSlotsChange]
  );

  const handleAddSlot = useCallback(() => {
    if (activeWorkspaceSlots.length >= MULTIIDE_CHATS_PER_WORKSPACE) return;
    const used = new Set(slots.map((s) => s.id));
    let id = "";
    do {
      seqRef.current += 1;
      id = `multi-${slots.length + seqRef.current}`;
    } while (used.has(id));
    onSlotsChange((prev) => [...prev, emptySlot(id, activeWorkspaceId)]);
    // A new chat must appear AT ONCE: with MAX_ROWS rows already open the window
    // pages to it instead of activating a chat that is not on screen.
    const nextOpenIds = openIds.includes(id)
      ? openIds
      : openIds.length >= MAX_ROWS
        ? [...openIds.slice(openIds.length - (MAX_ROWS - 1)), id]
        : [...openIds, id];
    patchActiveWorkspace({ activeId: id, openIds: nextOpenIds });
    flashTurn(1);
  }, [activeWorkspaceSlots, onSlotsChange, slots, activeWorkspaceId, openIds, patchActiveWorkspace, flashTurn]);

  // Create a new workspace with one fresh empty panel, then switch to it.
  const handleAddWorkspace = useCallback(() => {
    const usedWs = new Set(workspaces.map((w) => w.id));
    let wsId = "";
    let n = workspaces.length + 1;
    do {
      wsId = `ws-${n}`;
      n += 1;
    } while (usedWs.has(wsId));
    const usedSlots = new Set(slots.map((s) => s.id));
    let slotId = "";
    let m = slots.length + 1;
    do {
      slotId = `multi-${m}`;
      m += 1;
    } while (usedSlots.has(slotId));
    const slot = emptySlot(slotId, wsId);
    onSlotsChange((prev) => [...prev, slot]);
    setWorkspaceState((prev) => ({
      activeWorkspaceId: wsId,
      workspaces: [
        ...prev.workspaces,
        { id: wsId, name: "", activeId: slotId, openIds: [slotId] },
      ],
    }));
  }, [workspaces, slots, onSlotsChange]);

  const switchWorkspace = useCallback((id: string) => {
    setWorkspaceState((prev) =>
      prev.activeWorkspaceId === id ? prev : { ...prev, activeWorkspaceId: id }
    );
  }, []);

  /** Next / previous workspace via mouse arrows in the top stage switcher. */
  const stepWorkspace = useCallback((direction: 1 | -1) => {
    setWorkspaceState((prev) => {
      if (prev.workspaces.length < 2) return prev;
      const idx = Math.max(0, prev.workspaces.findIndex((w) => w.id === prev.activeWorkspaceId));
      const next = prev.workspaces[(idx + direction + prev.workspaces.length) % prev.workspaces.length];
      if (!next || next.id === prev.activeWorkspaceId) return prev;
      return { ...prev, activeWorkspaceId: next.id };
    });
  }, []);

  /**
   * Alt+1…9 — jump straight to that workspace in rail order. The rail is the
   * single source of truth, so the mapping is positional: Alt+1 is the first
   * workspace, Alt+9 the ninth when it exists.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      const match = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
      if (!match) return;
      const index = Number(match[1]) - 1;
      if (index < 0) return;
      const target = workspacesRef.current[index];
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      switchWorkspace(target.id);
      onRequestFocus?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onRequestFocus, switchWorkspace]);

  const handleCloseSlot = useCallback(
    (slotId: string) => {
      if (activeWorkspaceSlots.length <= 1) return;
      const closing = slots.find((s) => s.id === slotId);
      if (closing?.sessionId && statusBySlot[slotId]?.running) {
        void window.lopster?.stopGeneration(closing.sessionId).catch(() => undefined);
      }
      const remaining = activeWorkspaceSlots.filter((s) => s.id !== slotId);
      onSlotsChange((prev) => prev.filter((s) => s.id !== slotId));
      setStatusBySlot((prev) => {
        if (!(slotId in prev)) return prev;
        const copy = { ...prev };
        delete copy[slotId];
        return copy;
      });
      const nextOpenIds = openIds.filter((id) => id !== slotId);
      const nextActiveId = slotId === activeId ? remaining[0]?.id ?? null : activeId;
      patchActiveWorkspace({
        activeId: nextActiveId,
        openIds: nextOpenIds.length
          ? nextOpenIds
          : [remaining[0]?.id].filter((id): id is string => Boolean(id)),
      });
    },
    [activeWorkspaceSlots, slots, statusBySlot, onSlotsChange, openIds, activeId, patchActiveWorkspace]
  );

  // Delete a workspace: close all its chat panels via the same slot-removal path as
  // handleCloseSlot (drop from `slots` + status), then drop the workspace and re-point
  // activeWorkspaceId if it was active. Last remaining workspace cannot be deleted.
  const handleDeleteWorkspace = useCallback(
    (wsId: string) => {
      if (workspaces.length <= 1) return;
      setRenamingId((current) => (current === wsId ? null : current));
      const targetIds = new Set(slots.filter((s) => s.workspaceId === wsId).map((s) => s.id));
      // Stop any running chat before its panel is unmounted, so deleting a workspace
      // never leaves an orphaned run in the main process (same path as the Stop button).
      for (const slot of slots) {
        if (!targetIds.has(slot.id)) continue;
        if (statusBySlot[slot.id]?.running && slot.sessionId) {
          void window.lopster?.stopGeneration(slot.sessionId).catch(() => undefined);
        }
      }
      onSlotsChange((prev) => prev.filter((s) => !targetIds.has(s.id)));
      setStatusBySlot((prev) => {
        if (!targetIds.size) return prev;
        const copy = { ...prev };
        for (const id of targetIds) delete copy[id];
        return copy;
      });
      setWorkspaceState((prev) => {
        const remaining = prev.workspaces.filter((w) => w.id !== wsId);
        if (remaining.length === prev.workspaces.length) return prev;
        const activeWorkspaceId =
          prev.activeWorkspaceId === wsId ? remaining[0]?.id ?? prev.activeWorkspaceId : prev.activeWorkspaceId;
        return { activeWorkspaceId, workspaces: remaining };
      });
    },
    [workspaces, slots, statusBySlot, onSlotsChange]
  );

  const stableSlots = useMemo(() => slots.slice(0, MULTIIDE_MAX_SLOTS), [slots]);
  const activeSlotId: string | undefined =
    activeId && activeWorkspaceSlots.some((s) => s.id === activeId)
      ? activeId
      : activeWorkspaceSlots[0]?.id;
  /** 1-based position of the active chat in this workspace — what the pager shows. */
  const activeChatNumber = Math.max(
    1,
    activeWorkspaceSlots.findIndex((slot) => slot.id === activeSlotId) + 1
  );
  /** More chats than rows fit → the stage pages with ← / → and the pager appears. */
  const paged = activeWorkspaceSlots.length > MAX_ROWS;

  // Chat history is stored per project folder, so two panels on the same folder
  // report the SAME chats — count each folder once instead of double-counting.
  const { totalChats, runningPanels } = useMemo(() => {
    const byFolder = new Map<string, number>();
    let running = 0;
    for (const slot of activeWorkspaceSlots) {
      const status = statusBySlot[slot.id];
      if (!status) continue;
      if (status.running) running += 1;
      const key = slot.rootPath || "no-project";
      byFolder.set(key, Math.max(byFolder.get(key) ?? 0, status.sessionCount));
    }
    let chats = 0;
    for (const count of byFolder.values()) chats += count;
    return { totalChats: chats, runningPanels: running };
  }, [activeWorkspaceSlots, statusBySlot]);

  // Coding curtain: MultiIDE is live while any of its chats is streaming.
  useEffect(() => {
    setTabActivity("multiide", runningPanels > 0);
  }, [runningPanels]);
  useEffect(() => () => setTabActivity("multiide", false), []);

  const activeWorkspaceIndex = Math.max(
    0,
    workspaces.findIndex((ws) => ws.id === activeWorkspaceId)
  );
  const renderWorkspace = (ws: (typeof workspaces)[number], i: number) => {
            const active = ws.id === activeWorkspaceId;
            const wsSlots = slots.filter((s) => s.workspaceId === ws.id);
            const working = wsSlots.filter((s) => statusBySlot[s.id]?.running === true).length;
            const completed = wsSlots.filter((s) => {
              const st = statusBySlot[s.id];
              return Boolean(st) && st.running === false && st.sessionCount > 0;
            }).length;
            const wsRunning = working > 0;
            return (
              <div
                key={ws.id}
                className={`chat-workspace-item${active ? " is-active" : ""}${wsRunning ? " is-running" : ""}`}
                style={{ "--ws-accent": workspaceAccent(i) } as React.CSSProperties}
              >
                {renamingId === ws.id ? (
                  <div className="chat-workspace-btn is-editing">
                    <span className="chat-rail-dot" aria-hidden />
                    <input
                      ref={renameInputRef}
                      className="chat-workspace-rename"
                      value={renameDraft}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onKeyDown={(event) => handleRenameKeyDown(event, ws.id)}
                      onBlur={() => {
                        if (renameCancelRef.current) {
                          renameCancelRef.current = false;
                          return;
                        }
                        commitRename(ws.id);
                      }}
                      maxLength={WORKSPACE_NAME_MAX}
                      spellCheck={false}
                      aria-label="Имя воркспейса"
                      title="Enter — сохранить · Esc — отмена"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="chat-workspace-btn"
                    onClick={() => switchWorkspace(ws.id)}
                    onDoubleClick={() => beginRename(ws, i)}
                    title={`${workspaceLabel(ws, i)}${i < 9 ? ` · Alt+${i + 1}` : ""} · двойной клик — переименовать`}
                  >
                    <span className="chat-rail-dot" aria-hidden />
                    <span className="chat-workspace-name">{workspaceLabel(ws, i)}</span>
                    <span
                      className="chat-workspace-stats"
                      title={`${labels.workspaceWorking}: ${working} · ${labels.workspaceDone}: ${completed}`}
                      aria-label={`${labels.workspaceWorking}: ${working}, ${labels.workspaceDone}: ${completed}`}
                    >
                      <span className="chat-workspace-stat is-working">{working}</span>
                      <span className="chat-workspace-stat-divider" aria-hidden>
                        ·
                      </span>
                      <span className="chat-workspace-stat is-done">{completed}</span>
                    </span>
                  </button>
                )}
                {renamingId !== ws.id && (
                  <div className="chat-workspace-actions">
                    <button
                      type="button"
                      className="chat-workspace-action chat-workspace-rename-btn"
                      onClick={(event) => {
                        event.stopPropagation();
                        beginRename(ws, i);
                      }}
                      title="Переименовать воркспейс"
                      aria-label="Переименовать воркспейс"
                    >
                      <Pencil size={14} strokeWidth={1.8} aria-hidden />
                    </button>
                    {workspaces.length > 1 && (
                      <button
                        type="button"
                        className="chat-workspace-close"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteWorkspace(ws.id);
                        }}
                        title={labels.deleteWorkspace}
                        aria-label={labels.deleteWorkspace}
                      >
                        <X size={15} strokeWidth={1.9} aria-hidden />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
  };

  return (
    <div
      className={`chat-shell theme-workspace flex-1 min-w-0 min-h-0 overflow-hidden${
        shellUi.railCollapsed ? " is-rail-collapsed" : ""
      }${shellUi.asideCollapsed ? " is-aside-collapsed" : ""}`}
    >
      <StarFieldBackdrop dim={runningPanels > 0} />
      {/* ── Left rail: every chat panel, the running one is marked ── */}
      <aside className="chat-rail is-tree" aria-label={labels.chat || "Chats"} aria-hidden={shellUi.railCollapsed}>
        <header className="chat-rail-head">
          <span className="chat-rail-title">{labels.workspaces || "Workspaces"}</span>
          <div className="chat-rail-actions">
            <button
              type="button"
              className="chat-rail-add chat-rail-add-workspace"
              onClick={handleAddWorkspace}
              title={labels.newWorkspace || "New workspace"}
              aria-label={labels.newWorkspace || "New workspace"}
            >
              <LayoutGrid size={15} strokeWidth={1.8} aria-hidden />
            </button>
            <button
              type="button"
              className="chat-rail-add"
              onClick={handleAddSlot}
              disabled={activeWorkspaceSlots.length >= MULTIIDE_CHATS_PER_WORKSPACE}
              title={`${labels.newChat || "New chat panel"} (${activeWorkspaceSlots.length}/${MULTIIDE_CHATS_PER_WORKSPACE})`}
              aria-label={labels.newChat || "New chat panel"}
            >
              <Plus size={16} strokeWidth={1.9} aria-hidden />
            </button>
            <button
              type="button"
              className="chat-rail-add chat-rail-collapse"
              onClick={toggleRail}
              title="Скрыть панель чатов (Ctrl+B)"
              aria-label="Скрыть панель чатов"
              aria-expanded={!shellUi.railCollapsed}
            >
              <ChevronsLeft size={16} strokeWidth={1.8} aria-hidden />
            </button>
          </div>
        </header>

        {/* Workspace switcher — one click switches the whole set of chat panels. */}
        {/* Explorer tree: the workspaces are folders; the active one is expanded
            and its chat panels hang under it as branches. Folders after the
            active one follow the branches, so the order stays the real one. */}
        <div className="chat-workspace-list">
          {workspaces.slice(0, activeWorkspaceIndex + 1).map((ws, i) => renderWorkspace(ws, i))}
        </div>

        <header className="chat-rail-head chat-rail-subhead">
          <span className="chat-rail-title">{labels.chat || "Chats"}</span>
        </header>

        <div className="chat-rail-list" ref={railListRef}>
          {activeWorkspaceSlots.map((slot, index) => {
            const status = statusBySlot[slot.id];
            const running = Boolean(status?.running);
            const sessionCount = status?.sessionCount ?? 0;
            const isActive = slot.id === activeSlotId;
            const isOpen = openIds.includes(slot.id);
            const name = folderName(slot.rootPath);
            /* The note is stored per chat; a chat with nothing sent yet keys by
               its panel slot, i.e. this panel's index in the whole slot list —
               exactly the index the panel itself passes to chatNoteKey. */
            const noteSlotIndex = slots.findIndex((item) => item.id === slot.id);
            const note =
              chatNotes[
                chatNoteKey(
                  slot.rootPath,
                  slot.sessionId,
                  noteSlotIndex >= 0 ? noteSlotIndex : index
                ).key
              ] || null;
            return (
              <div
                key={slot.id}
                data-slot-id={slot.id}
                className={`chat-rail-item${isActive ? " is-active" : ""}${running ? " is-running" : ""}${isOpen ? " is-open" : ""}`}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(SLOT_DRAG, slot.id);
                  event.dataTransfer.effectAllowed = "copy";
                }}
              >
                <div className="chat-rail-main">
                <button
                  type="button"
                  className="chat-rail-btn"
                  onClick={() => focusSlot(slot.id)}
                  title={slot.rootPath || undefined}
                >
                  <span className="chat-rail-head-row">
                    <span className="chat-rail-dot" aria-hidden />
                    <span className="chat-rail-index">{String(index + 1).padStart(2, "0")}</span>
                    <span className="chat-rail-name">{name || labels.chat || "Agent Work"}</span>
                    {sessionCount > 0 && (
                      <span className="chat-rail-count" title={labels.chatHistory || "Chats"}>
                        {sessionCount}
                      </span>
                    )}
                  </span>
                  {/* The chat's own note from the header, in the same hue: the rail
                      then says what each chat is about, not only which folder it is in. */}
                  {note && (
                    <span
                      className="chat-rail-note"
                      style={{ color: chatNoteTint(note.hue) }}
                      title={note.text}
                    >
                      <span className="chat-rail-note-dot" aria-hidden />
                      <span className="chat-rail-note-text">{note.text}</span>
                    </span>
                  )}
                  {/* Full directory path, dimmed — the panel's working folder. */}
                  <span className="chat-rail-path">{slot.rootPath || labels.selectFolder || "No folder"}</span>
                  {running && (
                    <span className="chat-rail-think">
                      <ThinkingIndicator label="think" />
                    </span>
                  )}
                </button>
                {activeWorkspaceSlots.length > 1 && (
                  <button
                    type="button"
                    className="chat-rail-close"
                    onClick={() => handleCloseSlot(slot.id)}
                    title="Close panel"
                    aria-label="Close panel"
                  >
                    <X size={14} strokeWidth={1.9} aria-hidden />
                  </button>
                )}
                </div>
                {/* Repository this panel's folder is connected to. */}
                <GitBadge rootPath={slot.rootPath} />
              </div>
            );
          })}
        </div>

        {activeWorkspaceIndex < workspaces.length - 1 && (
          <div className="chat-workspace-list is-after">
            {workspaces
              .slice(activeWorkspaceIndex + 1)
              .map((ws, j) => renderWorkspace(ws, activeWorkspaceIndex + 1 + j))}
          </div>
        )}

        <footer className="chat-rail-foot">
          <span className="text-[11px] font-mono text-zinc-500">
            {`${activeWorkspaceSlots.length}/${MULTIIDE_CHATS_PER_WORKSPACE}`}
          </span>
        </footer>
      </aside>

      {/* ── Centre: single centred chat over subtle white graphic waves ──
          Other chats stay mounted (hidden) so background runs never die. */}
      <main
        className={`chat-stage is-single-stage${
          turn ? (turn > 0 ? " is-paging-next" : " is-paging-prev") : ""
        }`}
      >

        <div className="coding-stage-body">
        {stableSlots.map((slot, index) => {
          const visible = slot.id === activeSlotId;
          return (
          <div
            key={slot.id}
            className={`chat-stage-pane${visible ? " is-visible" : ""}`}
            aria-hidden={!visible}
          >
            <div className="chat-stage-frame">
              <MultiChatSlot
                slotId={slot.id}
                index={index}
                focused={visible}
                rootPath={slot.rootPath}
                sessionId={slot.sessionId}
                selectedModelId={slot.selectedModelId}
                agentMode={slot.agentMode}
                reasoningEffort={slot.reasoningEffort}
                skillsScout={slot.skillsScout === true}
                onToggleSkillsScout={() => toggleSkillsScout(slot.id)}
                onPersist={handlePersist}
                onStatusChange={handleStatusChange}
                providerConfig={providerConfig}
                labels={labels}
              />
            </div>
          </div>
          );
        })}
        </div>
      </main>

      {/* ── Right: live signal column (rain, ouroboros, connection telemetry) ── */}
      <ChatAside
        chatCount={totalChats}
        runningPanels={runningPanels}
        activeRootPath={activeWorkspaceSlots.find((s) => s.id === activeSlotId)?.rootPath || null}
        onOpenRunners={onOpenRunners}
        onCollapse={toggleAside}
      />

      {/* ── Folded columns leave a pull tab on the edge they came from ── */}
      {shellUi.railCollapsed && (
        <button
          type="button"
          className="chat-shell-handle is-left"
          onClick={toggleRail}
          title="Показать панель чатов (Ctrl+B)"
          aria-label="Показать панель чатов"
        >
          <ChevronRight size={13} strokeWidth={2} aria-hidden />
        </button>
      )}
      {shellUi.asideCollapsed && (
        <button
          type="button"
          className="chat-shell-handle is-right"
          onClick={toggleAside}
          title="Показать правую панель (Ctrl+Shift+B)"
          aria-label="Показать правую панель"
        >
          <ChevronLeft size={13} strokeWidth={2} aria-hidden />
        </button>
      )}

      {switcherOpen && (
        <ChatSwitcherModal
          slots={activeWorkspaceSlots.map((slot) => ({
            id: slot.id,
            rootPath: slot.rootPath,
            running: Boolean(statusBySlot[slot.id]?.running),
            sessionCount: statusBySlot[slot.id]?.sessionCount ?? 0,
          }))}
          activeId={activeSlotId}
          onPick={focusSlot}
          onClose={() => setSwitcherOpen(false)}
        />
      )}
    </div>
  );
};
export { MultiIdeWorkspace };
