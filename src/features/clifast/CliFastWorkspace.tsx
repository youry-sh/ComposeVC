import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Loader2,
  Minus,
  Plus,
  Settings,
  Square,
  TerminalSquare,
  X,
} from "lucide-react";
import type { ModeEntryProps } from "../../modes/modeRegistry";
import { DigitalMatrixSquare } from "./DigitalMatrixSquare";
import { CliFastTerminalPane, type CliFastTerminalRecord } from "./CliFastTerminalPane";
import { SetupCliAgentsModal } from "./SetupCliAgentsModal";
import { CliConfigEditorModal } from "./CliConfigEditorModal";
import "./cliFast.css";
import HubBackButton from "../hub/HubBackButton";

interface CliFastWorkspaceRecord {
  id: string;
  name: string;
  iconSeed: number;
  terminals: CliFastTerminalRecord[];
}

const FOCUSED_KEY = "composevc-clifast-focused";
const MAXIMIZED_KEY = "composevc-clifast-maximized";

const CliFastWorkspace: React.FC<ModeEntryProps> = ({ onSelectMode }) => {
  const [workspaces, setWorkspaces] = useState<CliFastWorkspaceRecord[]>([]);
  const [activeWsId, setActiveWsId] = useState<string>("");
  const [focusedId, setFocusedId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(FOCUSED_KEY);
    } catch {
      return null;
    }
  });
  const [maximizedId, setMaximizedId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(MAXIMIZED_KEY);
    } catch {
      return null;
    }
  });
  const [editingWsName, setEditingWsName] = useState(false);
  const [draftWsName, setDraftWsName] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [configAgentId, setConfigAgentId] = useState<string | null>(null);
  const [activeInstallCount, setActiveInstallCount] = useState(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (focusedId) window.localStorage.setItem(FOCUSED_KEY, focusedId);
      else window.localStorage.removeItem(FOCUSED_KEY);
    } catch {
      /* ignore */
    }
  }, [focusedId]);

  useEffect(() => {
    try {
      if (maximizedId) window.localStorage.setItem(MAXIMIZED_KEY, maximizedId);
      else window.localStorage.removeItem(MAXIMIZED_KEY);
    } catch {
      /* ignore */
    }
  }, [maximizedId]);

  useEffect(() => {
    const unsub = window.lopster?.onCliFastStatus?.((payload) => {
      if (!payload?.id) return;
      setWorkspaces((prev) =>
        prev.map((ws) => ({
          ...ws,
          terminals: ws.terminals.map((t) =>
            t.id === payload.id
              ? {
                  ...t,
                  agentId: payload.agentId,
                  agentName: payload.agentName,
                  agentAccent: payload.agentAccent,
                  status: payload.status,
                  statusDetail: payload.statusDetail,
                  lastActivityAt: payload.lastActivityAt,
                }
              : t
          ),
        }))
      );
    });
    return () => unsub?.();
  }, []);

  useEffect(() => {
    void window.lopster?.cliFastAgentsInstallStatus?.().then((st) => {
      if (st?.ok && Array.isArray(st.activeIds)) {
        setActiveInstallCount(st.activeIds.length);
      }
    }).catch(() => {});
    const unsub = window.lopster?.onCliFastInstallProgress?.((payload) => {
      if (Array.isArray(payload.activeIds)) {
        setActiveInstallCount(payload.activeIds.length);
      }
    });
    return () => unsub?.();
  }, []);

  const loadState = useCallback(async () => {
    const res = await window.lopster?.cliFastGetState?.();
    if (res?.ok && Array.isArray(res.workspaces) && res.workspaces.length > 0) {
      setWorkspaces(res.workspaces);
      const nextActive = res.workspaces.some((w) => w.id === res.activeWorkspaceId)
        ? res.activeWorkspaceId
        : res.workspaces[0].id;
      setActiveWsId(nextActive);
      const ws = res.workspaces.find((w) => w.id === nextActive) || res.workspaces[0];
      setFocusedId((prev) =>
        prev && ws.terminals.some((t) => t.id === prev) ? prev : ws.terminals[0]?.id ?? null
      );
      setMaximizedId((prev) =>
        prev && ws.terminals.some((t) => t.id === prev) ? prev : null
      );
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWsId) || workspaces[0] || null,
    [workspaces, activeWsId]
  );

  const terminals = activeWorkspace?.terminals || [];

  const updateActiveTerminals = (updater: (prev: CliFastTerminalRecord[]) => CliFastTerminalRecord[]) => {
    if (!activeWorkspace) return;
    setWorkspaces((prev) =>
      prev.map((w) => (w.id === activeWorkspace.id ? { ...w, terminals: updater(w.terminals) } : w))
    );
  };

  const handleSelectWorkspace = async (wsId: string) => {
    if (wsId === activeWsId) {
      setMaximizedId(null);
      return;
    }
    setActiveWsId(wsId);
    setMaximizedId(null);
    const targetWs = workspaces.find((w) => w.id === wsId);
    if (targetWs) {
      setFocusedId(targetWs.terminals[0]?.id ?? null);
    }
    await window.lopster?.cliFastSetActiveWorkspace?.(wsId);
    // Refresh from main so scrollback/cwds are synced cleanly
    const res = await window.lopster?.cliFastGetState?.();
    if (res?.ok && Array.isArray(res.workspaces)) {
      setWorkspaces(res.workspaces);
    }
  };

  const handleCreateWorkspace = async () => {
    const res = await window.lopster?.cliFastCreateWorkspace?.();
    if (res?.ok && res.workspace) {
      const created = res.workspace;
      setWorkspaces((prev) => [...prev, created]);
      setActiveWsId(created.id);
      setMaximizedId(null);
      setFocusedId(created.terminals[0]?.id ?? null);
    }
  };

  const handleRemoveWorkspace = async (e: React.MouseEvent, wsId: string) => {
    e.stopPropagation();
    if (workspaces.length <= 1) return;
    const res = await window.lopster?.cliFastRemoveWorkspace?.(wsId);
    if (res?.ok) {
      setWorkspaces((prev) => {
        const next = prev.filter((w) => w.id !== wsId);
        const nextActive = res.activeWorkspaceId || next[0]?.id || "";
        setActiveWsId(nextActive);
        const ws = next.find((w) => w.id === nextActive);
        setFocusedId(ws?.terminals[0]?.id ?? null);
        setMaximizedId(null);
        return next;
      });
    }
  };

  const commitWsRename = async () => {
    setEditingWsName(false);
    if (!activeWorkspace) return;
    const clean = draftWsName.trim();
    if (!clean || clean === activeWorkspace.name) return;
    const res = await window.lopster?.cliFastRenameWorkspace?.(activeWorkspace.id, clean);
    if (res?.ok) {
      setWorkspaces((prev) =>
        prev.map((w) => (w.id === activeWorkspace.id ? { ...w, name: res.name || clean } : w))
      );
    }
  };

  const handleAddTerminal = async () => {
    if (!activeWorkspace) return;
    const res = await window.lopster?.cliFastCreate?.({ workspaceId: activeWorkspace.id });
    if (res?.ok && res.terminal) {
      const created = res.terminal;
      updateActiveTerminals((prev) => [...prev, created]);
      setFocusedId(created.id);
    }
  };

  const handleRemoveTerminal = async (id: string) => {
    if (terminals.length <= 1) return;
    const res = await window.lopster?.cliFastRemove?.(id);
    if (res?.ok) {
      updateActiveTerminals((prev) => {
        const next = prev.filter((t) => t.id !== id);
        if (focusedId === id) setFocusedId(next[0]?.id ?? null);
        if (maximizedId === id) setMaximizedId(null);
        return next;
      });
    }
  };

  const handleRenameTerminal = async (id: string, title: string) => {
    const res = await window.lopster?.cliFastRename?.(id, title);
    if (res?.ok) {
      updateActiveTerminals((prev) =>
        prev.map((t) => (t.id === id ? { ...t, title: res.title || title } : t))
      );
    }
  };

  const handleClearTerminal = async (id: string) => {
    await window.lopster?.cliFastClear?.(id);
  };

  const handleRestartTerminal = async (id: string) => {
    await window.lopster?.cliFastRestart?.(id);
  };

  const handleResetGrid = async () => {
    if (!activeWorkspace) return;
    const res = await window.lopster?.cliFastResetGrid?.(9, activeWorkspace.id);
    if (res?.ok && Array.isArray(res.workspaces)) {
      setWorkspaces(res.workspaces);
      setMaximizedId(null);
    }
  };

  const handleDropOnPane = (targetId: string) => {
    if (!activeWorkspace || !draggingId || draggingId === targetId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    updateActiveTerminals((prev) => {
      const fromIdx = prev.findIndex((t) => t.id === draggingId);
      const toIdx = prev.findIndex((t) => t.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      void window.lopster?.cliFastReorder?.(next.map((t) => t.id), activeWorkspace.id);
      return next;
    });
    setDraggingId(null);
    setDragOverId(null);
  };

  const handleRunCommandInTerminal = (cmd: string) => {
    const targetId = focusedId || terminals[0]?.id;
    if (!targetId) return;
    window.lopster?.cliFastInput?.(targetId, `${cmd}\r`);
  };

  const focusSession = useCallback((id: string) => {
    setFocusedId(id);
  }, []);

  const visibleTerminals = maximizedId
    ? terminals.filter((t) => t.id === maximizedId)
    : terminals;

  const colsCount = maximizedId
    ? 1
    : visibleTerminals.length <= 1
      ? 1
      : visibleTerminals.length === 2 || visibleTerminals.length === 4
        ? 2
        : 3;

  return (
    <div className="cf-shell">
      {/* Top IDE bar */}
      <header className="cf-topbar">
        <div className="cf-topbar-left">
          <span className="cf-brand">
            <span className="cf-brand-main">COMPOSE</span>
            <span className="cf-brand-vc">VC</span>
            <span className="cf-brand-sep">//</span>
            <span className="cf-brand-mode">CLI-FAST</span>
          </span>

          {activeWorkspace && (
            editingWsName ? (
              <input
                type="text"
                value={draftWsName}
                autoFocus
                onChange={(e) => setDraftWsName(e.target.value)}
                onBlur={() => void commitWsRename()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void commitWsRename();
                  if (e.key === "Escape") setEditingWsName(false);
                }}
                className="cf-ws-name-input"
              />
            ) : (
              <button
                type="button"
                className="cf-ws-badge"
                title="Двойной клик — переименовать воркспейс"
                onDoubleClick={() => {
                  setDraftWsName(activeWorkspace.name);
                  setEditingWsName(true);
                }}
              >
                {activeWorkspace.name}
              </button>
            )
          )}

          <span className="cf-grid-badge" title="Активных терминалов в воркспейсе">
            {terminals.length}
          </span>
        </div>

        <div className="cf-winbtns">
          <button
            type="button"
            className="cf-winbtn"
            aria-label="Minimize"
            onClick={() => void window.lopster?.minimize?.()}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="cf-winbtn"
            aria-label="Maximize"
            onClick={() => void window.lopster?.toggleMaximize?.()}
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            className="cf-winbtn is-close"
            aria-label="Close"
            onClick={() => void window.lopster?.close?.()}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <div className="cf-body">
        {/* Left IDE navigation rail — no "Терминалы" label, dynamic workspaces + add button */}
        <aside className="cf-rail" aria-label="Cli-fast workspaces">
          <HubBackButton onClick={() => onSelectMode("hub")} tipPlacement="right" className="cf-hub-back" />

          <div className="cf-rail-sep" />

          <div className="cf-rail-workspaces">
            {workspaces.map((ws) => {
              const isActive = ws.id === activeWorkspace?.id;
              return (
                <div key={ws.id} className="cf-rail-ws-item">
                  <button
                    type="button"
                    className={`cf-rail-btn${isActive ? " is-active" : ""}`}
                    title={`${ws.name} (${ws.terminals.length})`}
                    aria-label={ws.name}
                    onClick={() => void handleSelectWorkspace(ws.id)}
                  >
                    <DigitalMatrixSquare
                      variant="workspace"
                      seed={ws.iconSeed}
                      active={isActive}
                    />
                  </button>
                  {workspaces.length > 1 && (
                    <button
                      type="button"
                      className="cf-rail-ws-del"
                      title={`Удалить ${ws.name}`}
                      aria-label={`Удалить ${ws.name}`}
                      onClick={(e) => void handleRemoveWorkspace(e, ws.id)}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="cf-rail-add"
            title="Создать новый воркспейс"
            aria-label="Создать новый воркспейс"
            onClick={() => void handleCreateWorkspace()}
          >
            <Plus className="w-4 h-4" />
          </button>

          {/* Bottom IDE tools on the left rail */}
          <div className="cf-rail-tools">
            <div className="cf-rail-sep" />

            <button
              type="button"
              className="cf-rail-tool"
              onClick={() => void handleAddTerminal()}
              title="Добавить новый терминал в воркспейс"
              aria-label="Добавить терминал"
            >
              <Plus className="w-4 h-4" />
              <span className="cf-rail-tool-sub">T</span>
            </button>

            {terminals.length < 9 && (
              <button
                type="button"
                className="cf-rail-tool"
                onClick={() => void handleResetGrid()}
                title="Дополнить сетку до 9 терминалов (3×3)"
                aria-label="Сетка 9"
              >
                <span className="cf-rail-tool-9">9</span>
              </button>
            )}

            <button
              type="button"
              className={`cf-rail-tool is-accent${activeInstallCount > 0 ? " is-busy" : ""}`}
              onClick={() => setSetupOpen(true)}
              title={
                activeInstallCount > 0
                  ? `Setup CLI Agents (устанавливается: ${activeInstallCount})`
                  : "Setup CLI Agents (установка 36 CLI)"
              }
              aria-label="Setup CLI Agents"
            >
              {activeInstallCount > 0 ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <TerminalSquare className="w-4 h-4" />
              )}
              {activeInstallCount > 0 && (
                <span className="cf-rail-tool-badge">{activeInstallCount}</span>
              )}
            </button>

            <button
              type="button"
              className="cf-rail-tool"
              onClick={() => {
                setConfigAgentId(null);
                setConfigOpen(true);
              }}
              title="Конфиги установленных CLI"
              aria-label="Конфиги CLI"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </aside>

        {/* Main terminal grid */}
        <main
          className="cf-grid"
          style={{
            gridTemplateColumns: `repeat(${colsCount}, minmax(0, 1fr))`,
          }}
        >
          {visibleTerminals.map((rec, idx) => (
            <CliFastTerminalPane
              key={rec.id}
              record={rec}
              index={idx}
              isFocused={focusedId === rec.id}
              isMaximized={maximizedId === rec.id}
              canDelete={terminals.length > 1}
              isDragOver={dragOverId === rec.id && draggingId !== rec.id}
              onFocus={(id) => focusSession(id)}
              onToggleMaximize={(id) =>
                setMaximizedId((prev) => (prev === id ? null : id))
              }
              onRename={(id, title) => void handleRenameTerminal(id, title)}
              onClear={(id) => void handleClearTerminal(id)}
              onRestart={(id) => void handleRestartTerminal(id)}
              onRemove={(id) => void handleRemoveTerminal(id)}
              onDragStart={(id) => setDraggingId(id)}
              onDragOver={(e, id) => {
                e.preventDefault();
                if (dragOverId !== id) setDragOverId(id);
              }}
              onDrop={handleDropOnPane}
              onDragEnd={() => {
                setDraggingId(null);
                setDragOverId(null);
              }}
            />
          ))}
        </main>
      </div>

      <SetupCliAgentsModal
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        onRunCommandInTerminal={handleRunCommandInTerminal}
        onOpenConfig={(agentId) => {
          setSetupOpen(false);
          setConfigAgentId(agentId);
          setConfigOpen(true);
        }}
      />

      <CliConfigEditorModal
        open={configOpen}
        initialAgentId={configAgentId}
        onClose={() => setConfigOpen(false)}
      />
    </div>
  );
};

export default CliFastWorkspace;
