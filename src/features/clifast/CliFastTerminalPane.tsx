import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  AlertCircle,
  Check,
  Eraser,
  GripVertical,
  Loader2,
  Maximize2,
  Minimize2,
  PauseCircle,
  RotateCw,
  Slash,
  Trash2,
} from "lucide-react";
import { CliAgentIcon } from "./CliAgentIcon";

export type CliSessionStatus =
  | "idle"
  | "in_progress"
  | "blocked"
  | "done"
  | "errored"
  | "cancelled";

export interface CliFastTerminalRecord {
  id: string;
  title: string;
  cwd: string;
  alive: boolean;
  pid: number;
  scrollback: string;
  agentId?: string | null;
  agentName?: string | null;
  agentAccent?: string | null;
  status?: CliSessionStatus;
  statusDetail?: string;
  lastActivityAt?: number;
}

export const STATUS_META: Record<
  CliSessionStatus,
  { label: string; color: string; short: string }
> = {
  idle: { label: "Готов", color: "#727271", short: "Idle" },
  in_progress: { label: "Работает", color: "#9c9c9b", short: "In progress" },
  blocked: { label: "Ждёт подтверждения", color: "#f59e0b", short: "Blocked" },
  done: { label: "Готово", color: "#a7a7a6", short: "Done" },
  errored: { label: "Ошибка", color: "#f43f5e", short: "Errored" },
  cancelled: { label: "Отменено", color: "#a2a2a1", short: "Cancelled" },
};

export const SessionStatusBadge: React.FC<{ status?: CliSessionStatus }> = ({
  status = "idle",
}) => {
  if (status === "idle") return null;
  const meta = STATUS_META[status];
  return (
    <span
      className={`cf-status-badge is-${status}`}
      style={{ backgroundColor: meta.color }}
      title={meta.label}
      aria-label={meta.label}
    >
      {status === "in_progress" && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
      {status === "done" && <Check className="w-2.5 h-2.5" strokeWidth={3} />}
      {status === "errored" && <AlertCircle className="w-2.5 h-2.5" strokeWidth={2.5} />}
      {status === "blocked" && <PauseCircle className="w-2.5 h-2.5" strokeWidth={2.5} />}
      {status === "cancelled" && <Slash className="w-2 h-2" strokeWidth={2.8} />}
    </span>
  );
};

interface Props {
  record: CliFastTerminalRecord;
  index: number;
  isFocused: boolean;
  isMaximized: boolean;
  canDelete: boolean;
  isDragOver: boolean;
  onFocus: (id: string) => void;
  onToggleMaximize: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onClear: (id: string) => void;
  onRestart: (id: string) => void;
  onRemove: (id: string) => void;
  onDragStart: (id: string) => void;
  onDragOver: (e: React.DragEvent, id: string) => void;
  onDrop: (id: string) => void;
  onDragEnd: () => void;
}

const COMPOSEVC_ASCII_ART = [
  " ██████╗ ██████╗ ███╗   ███╗██████╗  ██████╗ ███████╗███████╗██╗   ██╗ ██████╗",
  "██╔════╝██╔═══██╗████╗ ████║██╔══██╗██╔═══██╗██╔════╝██╔════╝██║   ██║██╔════╝",
  "██║     ██║   ██║██╔████╔██║██████╔╝██║   ██║███████╗█████╗  ██║   ██║██║     ",
  "██║     ██║   ██║██║╚██╔╝██║██╔═══╝ ██║   ██║╚════██║██╔══╝  ╚██╗ ██╔╝██║     ",
  "╚██████╗╚██████╔╝██║ ╚═╝ ██║██║     ╚██████╔╝███████║███████╗ ╚████╔╝ ╚██████╗",
  " ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝      ╚═════╝ ╚══════╝╚══════╝  ╚═══╝   ╚═════╝",
].join("\n");

function shortPath(p: string): string {
  if (!p) return "~";
  const parts = p.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return p;
  return `…/${parts.slice(-2).join("/")}`;
}

export const CliFastTerminalPane: React.FC<Props> = ({
  record,
  index,
  isFocused,
  isMaximized,
  canDelete,
  isDragOver,
  onFocus,
  onToggleMaximize,
  onRename,
  onClear,
  onRestart,
  onRemove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(record.title);
  const [alive, setAlive] = useState(record.alive);

  useEffect(() => {
    setDraftTitle(record.title);
  }, [record.title]);

  useEffect(() => {
    setAlive(record.alive);
  }, [record.alive]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new Terminal({
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Mono", Consolas, monospace',
      fontSize: 12,
      lineHeight: 1.32,
      scrollback: 25000,
      scrollOnUserInput: true,
      allowTransparency: true,
      theme: {
        background: "rgba(7, 7, 6, 0)",
        foreground: "#dededd",
        cursor: "#f1f1f0",
        cursorAccent: "#141413",
        selectionBackground: "rgba(255, 255, 255, 0.2)",
        black: "#161615",
        red: "#ff5c77",
        green: "#a7a7a6",
        yellow: "#facc15",
        blue: "#9a9a99",
        magenta: "#a4a4a3",
        cyan: "#a1a1a0",
        white: "#dededd",
        brightBlack: "#585857",
        brightRed: "#ff7a90",
        brightGreen: "#c8c8c7",
        brightYellow: "#fde047",
        brightBlue: "#bcbcbb",
        brightMagenta: "#c7c7c6",
        brightCyan: "#c3c3c2",
        brightWhite: "#f1f1f0",
      },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    xtermRef.current = term;
    fitRef.current = fit;

    const linkDisp = term.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const line = term.buffer.active.getLine(bufferLineNumber - 1);
        if (!line) {
          callback(undefined);
          return;
        }
        const text = line.translateToString(true);
        const urlRegex = /https?:\/\/[^\s"'<>()[\]]+/g;
        const links: Array<{
          range: { start: { x: number; y: number }; end: { x: number; y: number } };
          text: string;
          activate: (_event: MouseEvent, uri: string) => void;
        }> = [];
        let m: RegExpExecArray | null;
        while ((m = urlRegex.exec(text)) !== null) {
          const url = m[0].replace(/[.,;:!?]+$/, "");
          links.push({
            range: {
              start: { x: m.index + 1, y: bufferLineNumber },
              end: { x: m.index + url.length, y: bufferLineNumber },
            },
            text: url,
            activate: (_event, uri) => {
              void window.lopster?.openExternal?.(uri);
            },
          });
        }
        callback(links.length > 0 ? links : undefined);
      },
    });

    const safeFit = () => {
      try {
        fit.fit();
        window.lopster?.cliFastResize?.(record.id, term.cols, term.rows);
      } catch {
        /* ignore while hidden/resizing */
      }
    };

    const stripScrollbackErase = (chunk: string) => chunk.replace(/\x1b\[3J/g, "");
    const sanitizeReplay = (chunk: string) =>
      chunk
        .replace(/\x1b\[3J/g, "")
        // Strip terminal query sequences (DSR, DA, OSC color, Kitty keyboard, DECRQSS) so xterm won't emit replies into PTY
        .replace(/\x1b\[\??[0-9;]*n/g, "")
        .replace(/\x1b\[[>=?]?[0-9;]*c/g, "")
        .replace(/\x1b\[[?>=]?[0-9;]*[uq]/g, "")
        .replace(/\x1b\](?:4|10|11|12|52);[^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
        .replace(/\x1bP\$q[^\x1b]*\x1b\\/g, "");

    let replaying = true;
    let disposed = false;

    requestAnimationFrame(() => {
      if (disposed) return;
      safeFit();
      void window.lopster?.cliFastEnsure?.(record.id, term.cols, term.rows).then((res) => {
        if (disposed) return;
        if (!res?.ok) {
          replaying = false;
          return;
        }
        setAlive(true);
        if (res.scrollback) {
          term.write(sanitizeReplay(res.scrollback), () => {
            requestAnimationFrame(() => {
              replaying = false;
              term.scrollToBottom();
            });
          });
        } else {
          replaying = false;
        }
      }).catch(() => {
        replaying = false;
      });
    });

    const onDataDisp = term.onData((data) => {
      if (replaying) return;
      window.lopster?.cliFastInput?.(record.id, data);
    });

    // Auto-copy selected text to clipboard as soon as mouse selection finishes
    const onMouseUpCopy = () => {
      setTimeout(() => {
        if (term.hasSelection()) {
          const sel = term.getSelection();
          if (sel) {
            void navigator.clipboard?.writeText(sel).catch(() => {});
          }
        }
      }, 0);
    };
    host.addEventListener("mouseup", onMouseUpCopy);

    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.shiftKey && event.code === "KeyC") {
        const sel = term.getSelection();
        if (sel) void navigator.clipboard?.writeText(sel);
        return false;
      }
      if (mod && event.shiftKey && event.code === "KeyV") {
        void navigator.clipboard?.readText().then((txt) => {
          if (txt) window.lopster?.cliFastInput?.(record.id, txt);
        });
        return false;
      }
      return true;
    });

    const unsubData = window.lopster?.onCliFastData?.((payload) => {
      if (payload?.id === record.id) {
        term.write(stripScrollbackErase(payload.data));
        setAlive(true);
      }
    });

    const unsubExit = window.lopster?.onCliFastExit?.((payload) => {
      if (payload?.id === record.id) {
        setAlive(false);
        term.writeln(`\r\n\x1b[90m[process exited with code ${payload.exitCode ?? 0}]\x1b[0m`);
      }
    });

    const observer = new ResizeObserver(() => safeFit());
    observer.observe(host);

    return () => {
      disposed = true;
      host.removeEventListener("mouseup", onMouseUpCopy);
      observer.disconnect();
      linkDisp.dispose();
      onDataDisp.dispose();
      unsubData?.();
      unsubExit?.();
      term.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
  }, [record.id]);

  // Refit when maximized state toggles
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
        if (xtermRef.current) {
          window.lopster?.cliFastResize?.(record.id, xtermRef.current.cols, xtermRef.current.rows);
        }
      } catch {
        /* ignore */
      }
    });
    return () => cancelAnimationFrame(id);
  }, [isMaximized, record.id]);

  const commitRename = () => {
    setEditing(false);
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== record.title) {
      onRename(record.id, trimmed);
    } else {
      setDraftTitle(record.title);
    }
  };

  return (
    <section
      className={`cf-pane${isFocused ? " is-focused" : ""}${isMaximized ? " is-maximized" : ""}${isDragOver ? " is-drag-over" : ""}`}
      onMouseDown={() => {
        onFocus(record.id);
        xtermRef.current?.focus();
      }}
      onDragOver={(e) => onDragOver(e, record.id)}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(record.id);
      }}
    >
      {/* Custom transparent ASCII art watermark */}
      <pre className="cf-pane-ascii" aria-hidden="true">
        {COMPOSEVC_ASCII_ART}
      </pre>

      {/* Terminal card header */}
      <header
        className="cf-pane-head"
        draggable={!editing}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", record.id);
          onDragStart(record.id);
        }}
        onDragEnd={onDragEnd}
      >
        <span className="cf-pane-grip" title="Перетащить терминал">
          <GripVertical className="w-3.5 h-3.5" />
        </span>
        {record.agentId ? (
          <span className="cf-pane-agent-wrap" title={record.agentName || record.agentId}>
            <CliAgentIcon
              id={record.agentId}
              name={record.agentName || undefined}
              accent={record.agentAccent || undefined}
            />
            <SessionStatusBadge status={record.status} />
          </span>
        ) : (
          <span className={`cf-pane-dot${alive ? " is-alive" : ""}`} title={alive ? "Активен" : "Остановлен"} />
        )}
        <span className="cf-pane-idx">#{index + 1}</span>
        {record.agentName && (
          <span
            className="cf-pane-agent-tag"
            style={{
              color: record.agentAccent || "#dddddc",
              borderColor: record.agentAccent ? `${record.agentAccent}44` : "rgba(255,255,255,0.16)",
              background: record.agentAccent ? `${record.agentAccent}16` : "rgba(255,255,255,0.06)",
            }}
          >
            {record.agentName}
          </span>
        )}

        {editing ? (
          <input
            type="text"
            value={draftTitle}
            autoFocus
            onChange={(e) => setDraftTitle(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") {
                setDraftTitle(record.title);
                setEditing(false);
              }
            }}
            className="cf-pane-title-input"
          />
        ) : (
          <span
            className="cf-pane-title"
            title={`${record.title} · ${record.cwd} (двойной клик — переименовать)`}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setEditing(true);
            }}
          >
            {record.title}
          </span>
        )}

        <span className="cf-pane-cwd" title={record.cwd}>
          {shortPath(record.cwd)}
        </span>

        <div className="cf-pane-actions" onMouseDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="cf-pane-btn"
            title="Очистить вывод"
            onClick={() => {
              xtermRef.current?.clear();
              onClear(record.id);
            }}
          >
            <Eraser className="w-3 h-3" />
          </button>
          <button
            type="button"
            className="cf-pane-btn"
            title="Перезапустить сессию"
            onClick={() => {
              xtermRef.current?.clear();
              onRestart(record.id);
            }}
          >
            <RotateCw className="w-3 h-3" />
          </button>
          <button
            type="button"
            className="cf-pane-btn"
            title={isMaximized ? "Свернуть в сетку" : "Развернуть на весь экран"}
            onClick={() => onToggleMaximize(record.id)}
          >
            {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
          </button>
          {canDelete && (
            <button
              type="button"
              className="cf-pane-btn is-danger"
              title="Удалить терминал"
              onClick={() => onRemove(record.id)}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </header>

      <div ref={hostRef} className="cf-pane-xterm" />
    </section>
  );
};
