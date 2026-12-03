import React, { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Search, X } from "lucide-react";
import ChatMonoScroll from "./ChatMonoScroll";

/** One skill the background scout selected for the current task. */
export type SkillScoutSkill = {
  slug: string;
  name?: string;
  description?: string;
  why?: string;
};

/**
 * Live state of the background skill scout for one session.
 *
 * `phase` mirrors the backend: start → scan (once per library chunk) → select →
 * done, or error. `skills` holds the final, ordered list the main agent is
 * ordered to load. It is kept after the turn so the user can still see what the
 * lever picked for that chat.
 */
export type SkillScoutView = {
  phase?: "start" | "scan" | "select" | "done" | "error";
  total?: number;
  scanned?: number;
  available?: number;
  unavailable?: number;
  chunks?: number;
  chunk?: number;
  matched?: number;
  candidates?: number;
  fallback?: boolean;
  partial?: boolean;
  skills?: SkillScoutSkill[];
  note?: string;
  model?: string;
  elapsedMs?: number;
  error?: string;
};

type Props = {
  scout: SkillScoutView | null;
  onDismiss?: () => void;
};

/**
 * Compact "skill scout" line above the composer, same pattern as SubagentBar:
 * one quiet row while the scout reads the library chunk by chunk, then the
 * ordered list it handed to the agent (expanded on demand).
 *
 * Pure CSS spinner; the list scrolls through ChatMonoScroll, never through the
 * transcript's scroll owner.
 */
const SkillScoutBar: React.FC<Props> = ({ scout, onDismiss }) => {
  const [expanded, setExpanded] = useState(false);
  if (!scout) return null;

  const skills = Array.isArray(scout.skills) ? scout.skills : [];
  const matched = Number.isFinite(scout.matched) ? Number(scout.matched) : skills.length;
  const running = scout.phase !== "done" && scout.phase !== "error";
  const failed = scout.phase === "error" || (scout.phase === "done" && matched === 0 && Boolean(scout.error));
  const total = Number(scout.total) || 0;
  const scanned = Number(scout.scanned) || 0;
  const chunks = Number(scout.chunks) || 0;

  let meta = "";
  if (running) {
    if (scout.phase === "select") {
      meta = `отбирает из ${Number(scout.candidates) || matched} кандидатов`;
    } else if (scout.phase === "scan" && total > 0) {
      meta = `читает ${Math.min(scanned, total)}/${total}${chunks > 1 ? ` · ${chunks} чанков` : ""}`;
    } else {
      meta = total > 0 ? `библиотека: ${total}` : "читает библиотеку…";
    }
  } else if (failed) {
    meta = skills.length > 0 ? `подобрано ${matched} · эвристика` : "недоступен";
  } else if (matched > 0) {
    meta = `подобрано ${matched}${scout.fallback ? " · эвристика" : ""}${scout.partial ? " · частично" : ""}`;
  } else {
    meta = `подходящих нет${scout.fallback ? " · эвристика" : ""}`;
  }

  const metaTitle = [scout.note, scout.model ? `модель: ${scout.model}` : ""]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className={`skill-scout-bar${running ? " is-running" : ""}${matched > 0 ? " is-done" : ""}${
        failed ? " is-error" : ""
      }`}
      aria-label="Скаут скиллов"
      title="Агент обязан прочитать каждый скилл из списка перед работой"
    >
      <div className="skill-scout-head">
        {running ? (
          <span className="skill-scout-spin" aria-hidden />
        ) : failed ? (
          <AlertTriangle size={12} strokeWidth={2} className="skill-scout-mark" aria-hidden />
        ) : (
          <Search size={12} strokeWidth={2} className="skill-scout-mark" aria-hidden />
        )}
        <span className="skill-scout-title">Скаут скиллов</span>
        <span className="skill-scout-meta" title={metaTitle || undefined} role="status" aria-live="polite">
          {meta}
        </span>
        {skills.length > 0 && (
          <button
            type="button"
            className="skill-scout-toggle"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            title={expanded ? "Свернуть список" : "Показать отобранные скиллы"}
          >
            {expanded ? (
              <ChevronDown size={11} strokeWidth={2} aria-hidden />
            ) : (
              <ChevronRight size={11} strokeWidth={2} aria-hidden />
            )}
            <span className="skill-scout-toggle-count">{skills.length}</span>
          </button>
        )}
        {onDismiss && !running && (
          <button
            type="button"
            className="skill-scout-dismiss"
            onClick={onDismiss}
            title="Скрыть"
            aria-label="Скрыть скаут скиллов"
          >
            <X size={11} strokeWidth={2} aria-hidden />
          </button>
        )}
      </div>
      {expanded && skills.length > 0 && (
        <ChatMonoScroll className="skill-scout-list">
          {skills.map((skill, index) => (
            <div className="skill-scout-row" key={`${skill.slug}-${index}`}>
              <span className="skill-scout-index">{String(index + 1).padStart(2, "0")}</span>
              <div className="skill-scout-body">
                <div className="skill-scout-slug" title={skill.name && skill.name !== skill.slug ? skill.name : skill.slug}>
                  {skill.slug}
                  {skill.name && skill.name !== skill.slug && (
                    <span className="skill-scout-name">{skill.name}</span>
                  )}
                </div>
                {skill.why && <div className="skill-scout-why">{skill.why}</div>}
              </div>
            </div>
          ))}
        </ChatMonoScroll>
      )}
      {failed && scout.error && (
        <div className="skill-scout-error" title={scout.error}>
          <AlertTriangle size={11} strokeWidth={2} aria-hidden />
          <span className="truncate">{scout.error}</span>
        </div>
      )}
    </div>
  );
};

export default SkillScoutBar;
