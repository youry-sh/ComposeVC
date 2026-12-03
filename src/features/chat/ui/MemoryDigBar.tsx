import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, BookOpen, FileText, Search, Sparkles, X } from "lucide-react";
import ChatMonoScroll from "./ChatMonoScroll";
import MarkdownContent from "../../../shared/markdown/MarkdownContent";

export type MemoryDigFinding = {
  finding: string;
  source?: string;
  relevance?: "critical" | "high" | "medium" | "low";
};

/**
 * Live state of one timed memory dig (backend `memory_dig` progress).
 * start → dig (ticks every few seconds) → synth → done | error.
 */
export type MemoryDigView = {
  phase?: "start" | "dig" | "synth" | "done" | "error";
  startedAt?: number;
  deadlineAt?: number;
  minutes?: number;
  model?: string;
  queries?: number;
  reads?: number;
  notes?: number;
  last?: string;
  briefing?: string;
  findings?: MemoryDigFinding[];
  digestFile?: string | null;
  elapsedMs?: number;
  error?: string;
};

type Props = {
  dig: MemoryDigView | null;
  onDismiss?: () => void;
};

const mmss = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const RELEVANCE_LABEL: Record<string, string> = {
  critical: "критично",
  high: "важно",
  medium: "средне",
  low: "слабо",
};

/** «итог»: what the memory dig handed to the agent, in a proper modal. */
const MemoryBriefModal: React.FC<{
  dig: MemoryDigView;
  briefing: string;
  timer: string;
  queries: number;
  reads: number;
  notes: number;
  onClose: () => void;
}> = ({ dig, briefing, timer, queries, reads, notes, onClose }) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const findings = Array.isArray(dig.findings) ? dig.findings.filter((item) => item && item.finding) : [];

  return createPortal(
    <div
      className="memory-brief-scrim"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="memory-brief" role="dialog" aria-modal="true" aria-label="Итог памяти">
        <header className="memory-brief-head">
          <span className="memory-brief-kick">ПАМЯТЬ · ИТОГ</span>
          <span className="memory-brief-stats">
            {timer ? <span>⏱ {timer}</span> : null}
            <span>
              <Search size={10} strokeWidth={2} aria-hidden /> {queries}
            </span>
            <span>
              <BookOpen size={10} strokeWidth={2} aria-hidden /> {reads}
            </span>
            <span>
              <Sparkles size={10} strokeWidth={2} aria-hidden /> {notes}
            </span>
          </span>
          <span className="flex-1" />
          <button type="button" className="memory-brief-close" onClick={onClose} aria-label="Закрыть" title="Закрыть · Esc">
            <X size={13} strokeWidth={2} aria-hidden />
          </button>
        </header>
        <ChatMonoScroll className="memory-brief-scroll">
          <div className="memory-brief-body">
            <div className="memory-brief-label">Передано агенту</div>
            <MarkdownContent content={briefing} />
            {findings.length > 0 && (
              <>
                <div className="memory-brief-label">Находки · {findings.length}</div>
                <ul className="memory-brief-findings">
                  {findings.map((item, i) => (
                    <li key={i} className={`is-${item.relevance || "medium"}`}>
                      <span className="memory-brief-rel">{RELEVANCE_LABEL[item.relevance || "medium"] || item.relevance}</span>
                      <span className="memory-brief-finding">{item.finding}</span>
                      {item.source ? <span className="memory-brief-source">{item.source}</span> : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </ChatMonoScroll>
        <footer className="memory-brief-foot">
          {dig.digestFile ? <span>global-memory/{dig.digestFile}</span> : <span>дайджест не сохранён</span>}
          {dig.model ? <span>модель: {dig.model}</span> : null}
        </footer>
      </div>
    </div>,
    document.body
  );
};

/**
 * "Memory" line above the composer: while the digger runs, a clean countdown
 * with a thin time rail and what it is doing; afterwards, the briefing that was
 * handed to the agent (expanded on demand).
 */
const MemoryDigBar: React.FC<Props> = ({ dig, onDismiss }) => {
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const running = Boolean(dig) && dig?.phase !== "done" && dig?.phase !== "error";

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (dig?.phase === "start") setExpanded(false);
  }, [dig?.phase]);

  if (!dig) return null;

  const failed = dig.phase === "error";
  const startedAt = Number(dig.startedAt) || 0;
  const deadlineAt = Number(dig.deadlineAt) || 0;
  const span = deadlineAt > startedAt ? deadlineAt - startedAt : 0;
  const left = deadlineAt ? deadlineAt - now : 0;
  const progress = span ? Math.min(1, Math.max(0, (now - startedAt) / span)) : 0;
  const notes = Number(dig.notes) || 0;
  const queries = Number(dig.queries) || 0;
  const reads = Number(dig.reads) || 0;
  const briefing = typeof dig.briefing === "string" ? dig.briefing.trim() : "";

  const phaseText = failed
    ? "ошибка"
    : dig.phase === "synth"
      ? "собираю итог"
      : dig.phase === "done"
        ? "готово"
        : dig.phase === "start"
          ? "запуск"
          : "копаю";
  // Right side: elapsed against the limit while it runs, total time once done.
  const timer = failed
    ? ""
    : running
      ? span
        ? `${mmss(Math.min(span, now - startedAt))} / ${mmss(span)}`
        : "…"
      : mmss(Number(dig.elapsedMs) || span);
  const last = running && dig.last ? dig.last : "";

  return (
    <div
      className={`memory-dig-bar is-countdown${running ? " is-running" : ""}${dig.phase === "done" ? " is-done" : ""}${failed ? " is-error" : ""}`}
      aria-label="Память"
      title={dig.model ? `модель: ${dig.model}` : undefined}
    >
      <div className="memory-dig-head">
        <span className="memory-dig-state" aria-hidden>
          {failed ? (
            <AlertTriangle size={12} strokeWidth={2} />
          ) : running ? (
            <span className="memory-dig-spin" />
          ) : (
            "✓"
          )}
        </span>
        <span className="memory-dig-title">
          Память <span className="memory-dig-phase">· {phaseText}</span>
        </span>
        <span className="memory-dig-timer">{timer}</span>
        {briefing && !running && (
          <button
            type="button"
            className="memory-dig-btn"
            onClick={() => setExpanded((value) => !value)}
            aria-haspopup="dialog"
            title="Показать, что память передала агенту"
          >
            <FileText size={11} strokeWidth={2} aria-hidden />
            итог
          </button>
        )}
        {onDismiss && !running && (
          <button type="button" className="memory-dig-btn is-icon" onClick={onDismiss} title="Скрыть" aria-label="Скрыть">
            <X size={11} strokeWidth={2} aria-hidden />
          </button>
        )}
      </div>
      {!failed && (
        <div className="memory-dig-rail" aria-hidden>
          <span style={{ transform: `scaleX(${running ? (dig.phase === "synth" ? 1 : progress) : 1})` }} />
        </div>
      )}
      <div className="memory-dig-stats" role="status" aria-live="polite">
        {failed ? (
          <span className="memory-dig-error">{dig.error || "недоступна"}</span>
        ) : (
          <>
            <span title="поисков">
              <Search size={10} strokeWidth={2} aria-hidden /> {queries}
            </span>
            <span title="прочитано заметок">
              <BookOpen size={10} strokeWidth={2} aria-hidden /> {reads}
            </span>
            <span title="находок">
              <Sparkles size={10} strokeWidth={2} aria-hidden /> {notes}
            </span>
            {last ? (
              <span className="memory-dig-last" title={last}>
                «{last}»
              </span>
            ) : !running ? (
              <span className="memory-dig-last">передано агенту</span>
            ) : null}
          </>
        )}
      </div>
      {expanded && briefing && (
        <MemoryBriefModal
          dig={dig}
          briefing={briefing}
          timer={timer}
          queries={queries}
          reads={reads}
          notes={notes}
          onClose={() => setExpanded(false)}
        />
      )}
    </div>
  );
};

export default MemoryDigBar;
