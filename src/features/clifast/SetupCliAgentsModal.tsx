import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Loader2, Play, RefreshCw, Search, Settings, Square, X } from "lucide-react";
import { CliAgentIcon } from "./CliAgentIcon";

export interface CliAgentEntry {
  id: string;
  name: string;
  category: string;
  runtime: string;
  binaries: string[];
  runCmd: string;
  accent: string;
  description: string;
  installWin: string;
  installLinux: string;
  installed: boolean;
  installedPath: string;
}

interface RuntimeStatus {
  platform: string;
  node: boolean;
  npm: boolean;
  python: boolean;
  pip: boolean;
  git: boolean;
  curl: boolean;
}

interface InstallJobSnapshot {
  id: string;
  name: string;
  status: "running" | "done" | "error" | "canceled";
  progress: number;
  logs: string[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  onRunCommandInTerminal: (cmd: string) => void;
  onOpenConfig: (agentId: string) => void;
}

export const SetupCliAgentsModal: React.FC<Props> = ({
  open,
  onClose,
  onRunCommandInTerminal,
  onOpenConfig,
}) => {
  const [agents, setAgents] = useState<CliAgentEntry[]>([]);
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "installed" | "missing">("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [jobs, setJobs] = useState<InstallJobSnapshot[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const scan = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.lopster?.cliFastAgentsScan?.();
      if (res?.ok) {
        setAgents(res.agents || []);
        setRuntime(res.runtime || null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const syncInstallStatus = useCallback(async () => {
    try {
      const st = await window.lopster?.cliFastAgentsInstallStatus?.();
      if (st?.ok && Array.isArray(st.jobs)) {
        setJobs(st.jobs);
        const mergedLogs = st.jobs.flatMap((j) => j.logs || []).slice(-250);
        if (mergedLogs.length > 0) setLogs(mergedLogs);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void scan();
    void syncInstallStatus();
  }, [open, scan, syncInstallStatus]);

  useEffect(() => {
    if (!open) return;
    const unsub = window.lopster?.onCliFastInstallProgress?.((payload) => {
      if (Array.isArray(payload.jobs)) {
        setJobs(payload.jobs);
      }
      if (payload.line) {
        setLogs((prev) => [...prev.slice(-240), payload.line!]);
      }
      if (payload.finished) {
        void scan();
      }
    });
    return () => unsub?.();
  }, [open, scan]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const runningIds = useMemo(
    () => new Set(jobs.filter((j) => j.status === "running").map((j) => j.id)),
    [jobs]
  );

  const overallProgress = useMemo(() => {
    if (jobs.length === 0) return 0;
    const activeOrDone = jobs.filter((j) => j.status === "running" || j.status === "done");
    if (activeOrDone.length === 0) return 100;
    const sum = activeOrDone.reduce((acc, j) => acc + (j.progress || 0), 0);
    return Math.round(sum / activeOrDone.length);
  }, [jobs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter((a) => {
      if (filter === "installed" && !a.installed) return false;
      if (filter === "missing" && a.installed) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.runCmd.toLowerCase().includes(q)
      );
    });
  }, [agents, search, filter]);

  const installedCount = useMemo(() => agents.filter((a) => a.installed).length, [agents]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds(new Set(filtered.map((a) => a.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const runInstall = async (ids: string[]) => {
    const toStart = ids.filter((id) => !runningIds.has(id));
    if (toStart.length === 0) return;
    await window.lopster?.cliFastAgentsInstall?.(toStart);
  };

  if (!open) return null;

  const isWin = runtime?.platform === "win32";
  const activeCount = runningIds.size;

  return (
    <div
      className="cf-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cf-setup-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cf-modal">
        <header className="cf-modal-head">
          <div>
            <h2 id="cf-setup-title" className="cf-modal-title">
              Setup CLI Agents
            </h2>
            <p className="cf-modal-sub">
              Кроссплатформенная установка ({isWin ? "Windows" : "Linux"}) · можно запускать несколько сразу и закрывать окно — загрузка продолжится в фоне
            </p>
          </div>
          <div className="cf-modal-head-right">
            <button
              type="button"
              className="cf-btn"
              disabled={loading}
              onClick={() => void scan()}
              title="Пересканировать установленные CLI"
            >
              <RefreshCw className={`w-3.5 h-3.5${loading ? " animate-spin" : ""}`} />
              <span>Обновить</span>
            </button>
            <button
              type="button"
              className="cf-modal-close"
              onClick={onClose}
              title="Закрыть (установка продолжится в фоне)"
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* System runtime strip */}
        <div className="cf-runtime-bar">
          <span className="cf-runtime-label">Среда:</span>
          {[
            { label: "Node.js", ok: runtime?.node },
            { label: "npm", ok: runtime?.npm },
            { label: "Python", ok: runtime?.python },
            { label: "pip", ok: runtime?.pip },
            { label: "git", ok: runtime?.git },
            { label: "curl", ok: runtime?.curl },
          ].map((item) => (
            <span
              key={item.label}
              className={`cf-runtime-chip${item.ok ? " is-ok" : " is-missing"}`}
              title={item.ok ? "Найден в системе" : "Отсутствует — установится автоматически при необходимости"}
            >
              <span className="cf-runtime-dot" />
              {item.label}
            </span>
          ))}
          <span className="cf-runtime-count">
            Установлено: <strong>{installedCount}</strong> / {agents.length}
          </span>
        </div>

        {/* Toolbar */}
        <div className="cf-modal-toolbar">
          <div className="cf-search-box">
            <Search className="w-3.5 h-3.5 opacity-50" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск CLI-агента (claude, codex, gemini, aider...)"
              className="cf-search-input"
            />
          </div>

          <div className="cf-filter-group">
            {(
              [
                { id: "all", label: `Все (${agents.length})` },
                { id: "installed", label: `Установлены (${installedCount})` },
                { id: "missing", label: `Доступны (${agents.length - installedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`cf-filter-btn${filter === tab.id ? " is-active" : ""}`}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="cf-bulk-actions">
            <button
              type="button"
              className="cf-btn"
              onClick={selectedIds.size === filtered.length && filtered.length > 0 ? clearSelection : selectAllFiltered}
              disabled={filtered.length === 0}
            >
              {selectedIds.size === filtered.length && filtered.length > 0 ? "Снять" : "Выбрать все"}
            </button>
            {activeCount > 0 && (
              <button
                type="button"
                className="cf-btn is-danger"
                onClick={() => void window.lopster?.cliFastAgentsCancelInstall?.()}
                title="Остановить все текущие установки"
              >
                <Square className="w-3 h-3" />
                <span>Стоп ({activeCount})</span>
              </button>
            )}
            <button
              type="button"
              className="cf-btn is-primary"
              disabled={selectedIds.size === 0}
              onClick={() => void runInstall(Array.from(selectedIds))}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Установить ({selectedIds.size})</span>
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="cf-table-wrap">
          <table className="cf-table">
            <thead>
              <tr>
                <th className="w-9 text-center" />
                <th>CLI Агент</th>
                <th>Категория</th>
                <th>Команда</th>
                <th>Статус</th>
                <th className="text-right">Действие</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((agent) => {
                const checked = selectedIds.has(agent.id);
                const isRunning = runningIds.has(agent.id);
                return (
                  <tr key={agent.id} className={checked ? "is-selected" : ""}>
                    <td className="text-center">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(agent.id)}
                        className="cf-checkbox"
                        aria-label={`Выбрать ${agent.name}`}
                      />
                    </td>
                    <td>
                      <div className="cf-agent-cell">
                        <CliAgentIcon id={agent.id} name={agent.name} accent={agent.accent} />
                        <div className="min-w-0">
                          <div className="cf-agent-name">{agent.name}</div>
                          <div className="cf-agent-desc">{agent.description}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="cf-cat-badge">{agent.category}</span>
                    </td>
                    <td>
                      <code className="cf-cmd-code">{agent.runCmd}</code>
                    </td>
                    <td>
                      {isRunning ? (
                        <span className="cf-status-pill is-installed">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Установка...
                        </span>
                      ) : agent.installed ? (
                        <span className="cf-status-pill is-installed" title={agent.installedPath}>
                          <Check className="w-3 h-3" />
                          Установлен
                        </span>
                      ) : (
                        <span className="cf-status-pill is-missing">Не установлен</span>
                      )}
                    </td>
                    <td className="text-right">
                      <div className="cf-row-actions">
                        <button
                          type="button"
                          className="cf-btn cf-btn-xs"
                          title={`Открыть конфигурацию ${agent.name}`}
                          onClick={() => onOpenConfig(agent.id)}
                        >
                          <Settings className="w-3 h-3" />
                          <span>Конфиг</span>
                        </button>
                        {agent.installed && !isRunning && (
                          <button
                            type="button"
                            className="cf-btn cf-btn-xs"
                            title={`Запустить "${agent.runCmd}" в активном терминале`}
                            onClick={() => {
                              onRunCommandInTerminal(agent.runCmd);
                              onClose();
                            }}
                          >
                            <Play className="w-3 h-3" />
                            <span>Запуск</span>
                          </button>
                        )}
                        {isRunning ? (
                          <button
                            type="button"
                            className="cf-btn cf-btn-xs is-danger"
                            onClick={() => void window.lopster?.cliFastAgentsCancelInstall?.(agent.id)}
                            title="Отменить установку"
                          >
                            <Square className="w-2.5 h-2.5" />
                            <span>Стоп</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={`cf-btn cf-btn-xs${agent.installed ? "" : " is-primary"}`}
                            onClick={() => void runInstall([agent.id])}
                            title={agent.installed ? `Переустановить ${agent.name}` : `Установить ${agent.name}`}
                          >
                            {agent.installed ? (
                              <RefreshCw className="w-3 h-3" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>{agent.installed ? "Переустановить" : "Установить"}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Live install log */}
        {logs.length > 0 && (
          <div className="cf-install-log-wrap">
            <div className="cf-install-bar">
              <div className="cf-install-bar-fill" style={{ width: `${overallProgress}%` }} />
            </div>
            <div className="cf-install-log">
              {logs.map((line, i) => (
                <div key={i} className="cf-install-line">
                  {line}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
