import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Clock, Folder, Square, Target, X } from "lucide-react";
import MarkdownContent from "../../shared/markdown/MarkdownContent";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import { MiniAgentGlyph } from "./icons";
import type { MiniAgent, MiniAgentReport } from "./store";

type Props = {
  agent: MiniAgent;
  reports: MiniAgentReport[];
  onClose: () => void;
};

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(report: MiniAgentReport): string {
  const ms = Math.max(0, report.finishedAt - report.startedAt);
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))} с`;
  return `${Math.round(ms / 60000)} мин`;
}

function statusLabel(status: MiniAgentReport["status"]): string {
  if (status === "error") return "ошибка";
  if (status === "stopped") return "остановлен";
  return "готово";
}

function statusIcon(status: MiniAgentReport["status"]) {
  if (status === "error") return <AlertTriangle size={11} strokeWidth={2} aria-hidden />;
  if (status === "stopped") return <Square size={10} strokeWidth={2} aria-hidden />;
  return <Check size={12} strokeWidth={2} aria-hidden />;
}

const MiniAgentReportsModal: React.FC<Props> = ({ agent, reports, onClose }) => {
  const [selectedId, setSelectedId] = useState<string | null>(reports[0]?.id || null);

  useEffect(() => {
    if (!reports.length) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !reports.some((report) => report.id === selectedId)) {
      setSelectedId(reports[0].id);
    }
  }, [reports, selectedId]);

  const selected = useMemo(
    () => reports.find((report) => report.id === selectedId) || reports[0] || null,
    [reports, selectedId]
  );

  const editedFiles = useMemo(() => {
    if (!selected) return [];
    const seen = new Set<string>();
    const files: string[] = [];
    for (const tool of selected.tools) {
      if (!tool.path) continue;
      if (!/edit|write|create|patch|replace/i.test(tool.name)) continue;
      if (seen.has(tool.path)) continue;
      seen.add(tool.path);
      files.push(tool.path);
    }
    return files.slice(0, 40);
  }, [selected]);

  return createPortal(
    <div
      className="mini-agent-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="mini-agent-modal is-reports" role="dialog" aria-modal="true" aria-label={`Отчёты ${agent.name}`}>
        <header className="mini-agent-modal-head">
          <div className="mini-agent-modal-title-wrap">
            <span className="mini-agent-modal-glyph">
              <MiniAgentGlyph id={agent.icon} size={18} />
            </span>
            <div className="mini-agent-modal-title-block">
              <span className="mini-agent-modal-title">Отчёты · {agent.name}</span>
              <span className="mini-agent-modal-sub">{reports.length} запусков · история хранится локально</span>
            </div>
          </div>
          <button type="button" className="mini-agent-modal-close" onClick={onClose} aria-label="Закрыть">
            <X size={15} strokeWidth={2} />
          </button>
        </header>

        {reports.length === 0 ? (
          <div className="mini-agent-reports-empty">
            <Clock size={22} strokeWidth={1.6} aria-hidden />
            <span>Пока нет отчётов. Запусти агента двойным кликом по иконке.</span>
          </div>
        ) : (
          <div className="mini-agent-reports-layout">
            <aside className="mini-agent-report-list">
              <ChatMonoScroll className="mini-agent-report-list-scroll">
                {reports.map((report) => (
                  <button
                    key={report.id}
                    type="button"
                    className={`mini-agent-report-item is-${report.status}${report.id === selected?.id ? " is-active" : ""}`}
                    onClick={() => setSelectedId(report.id)}
                  >
                    <span className="mini-agent-report-status">{statusIcon(report.status)}</span>
                    <span className="mini-agent-report-item-main">
                      <span className="mini-agent-report-item-time">{formatDate(report.startedAt)}</span>
                      <span className="mini-agent-report-item-meta">
                        {statusLabel(report.status)} · {formatDuration(report)}
                        {report.scope && report.scope.trim() ? " · по области" : " · весь проект"}
                      </span>
                    </span>
                  </button>
                ))}
              </ChatMonoScroll>
            </aside>

            <section className="mini-agent-report-detail">
              {selected && (
                <>
                  <div className="mini-agent-report-meta">
                    <span className={`mini-agent-report-chip is-${selected.status}`}>
                      {statusIcon(selected.status)} {statusLabel(selected.status)}
                    </span>
                    <span className="mini-agent-report-chip">
                      <Clock size={11} strokeWidth={2} aria-hidden /> {formatDuration(selected)}
                    </span>
                    {selected.cwd && (
                      <span className="mini-agent-report-chip" title={selected.cwd}>
                        <Folder size={11} strokeWidth={2} aria-hidden /> {selected.cwd.replace(/[\\/]+$/, "")}
                      </span>
                    )}
                    {selected.modelId && <span className="mini-agent-report-chip">{selected.modelId}</span>}
                    <span
                      className={`mini-agent-report-chip${(selected.scope || "").trim() ? " is-scope" : ""}`}
                      title={(selected.scope || "").trim() || "Область не задана — весь проект"}
                    >
                      <Target size={11} strokeWidth={2} aria-hidden />{" "}
                      {(selected.scope || "").trim() || "весь проект"}
                    </span>
                    <span className="mini-agent-report-chip">{selected.tools.length} инструментов</span>
                  </div>
                  <ChatMonoScroll className="mini-agent-report-body">
                    <div className="mini-agent-report-content">
                      {editedFiles.length > 0 && (
                        <div className="mini-agent-edited">
                          <span className="mini-agent-edited-title">Изменённые файлы</span>
                          <div className="mini-agent-edited-list">
                            {editedFiles.map((path) => (
                              <span key={path} className="mini-agent-edited-chip" title={path}>
                                {path}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {selected.tools.length > 0 && (
                        <details className="mini-agent-brief">
                          <summary>Журнал инструментов · {selected.tools.length}</summary>
                          <div className="mini-agent-tool-log">
                            {selected.tools.map((tool, index) => (
                              <div key={`${tool.toolCallId || tool.name}-${index}`} className="mini-agent-tool-row">
                                <span className={`mini-agent-tool-mark${tool.ok === false ? " is-error" : ""}`} aria-hidden />
                                <span className="mini-agent-tool-name">{tool.name}</span>
                                {tool.path && <span className="mini-agent-tool-path">{tool.path}</span>}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                      {selected.contextBrief && (
                        <details className="mini-agent-brief">
                          <summary>Контекст чата от Сократа</summary>
                          <div className="mini-agent-brief-body">
                            <MarkdownContent content={selected.contextBrief} />
                          </div>
                        </details>
                      )}
                      <MarkdownContent content={selected.text} />
                    </div>
                  </ChatMonoScroll>
                </>
              )}
            </section>
          </div>
        )}

        <footer className="mini-agent-modal-foot">
          <div className="mini-agent-foot-spacer" />
          <button type="button" className="mini-agent-action" onClick={onClose}>
            Закрыть
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
};

export default MiniAgentReportsModal;
