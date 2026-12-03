import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";
import { plainPreview, SubagentChildTool } from "./subagent-child-tool";
import type { SubagentResult } from "./changed-files-summary";


const SubagentCard: React.FC<{
  step: AgentToolProgress;
  isRunning: boolean;
  failed: boolean;
  result?: SubagentResult;
  more?: string;
  collapse?: string;
  collapseUnits?: string;
  allUnitsCount?: string;
}> = React.memo(({ step, isRunning, failed, result, more, collapse, collapseUnits, allUnitsCount }) => {
  const [expanded, setExpanded] = useState(false);
  // Keep subagents compact by default: the live header is enough unless the
  // person wants to inspect individual workers or their nested tool activity.
  // Timeline layout: every agent is its own event, so the unit list is open by
  // default (capped at 8 with "all N" below); "hide" still folds it away.
  const [showUnits, setShowUnits] = useState(true);
  const [showAllUnits, setShowAllUnits] = useState(false);
  const input = (step.input || {}) as Record<string, unknown>;
  const isWait = step.name === "wait_subagents";
  const isBatch =
    step.name === "spawn_subagent_batch" ||
    step.batch === true ||
    Boolean(result?.results && Array.isArray(result.results));
  const desc =
    step.description ||
    result?.description ||
    result?.summary ||
    (typeof input.description === "string" ? input.description : "") ||
    (isWait ? "background agents" : isBatch ? "batch" : "subagent");
  const mode =
    isWait
      ? "wait"
      : step.mode || result?.mode || (typeof input.mode === "string" ? input.mode : isBatch ? "worker" : "explore");
  // Council / batch may attach the resolved API model — show name, not a stale config id.
  const modelLabel = String(
    step.displayLabel ||
      step.modelName ||
      (result as { displayLabel?: string; modelName?: string } | undefined)?.displayLabel ||
      (result as { modelName?: string } | undefined)?.modelName ||
      ""
  ).trim();
  const total = step.total ?? result?.total ?? (result?.results?.length || 0);
  // wait_subagents reports {total, failed}; batches report ok/fail counts.
  const completed =
    step.completed ??
    (result
      ? isWait
        ? result.total ?? result.results?.length ?? 0
        : (result.ok_count ?? 0) + (result.fail_count ?? 0) || result.results?.length || 0
      : undefined);
  const statusText = isRunning
    ? step.statusText ||
      (isBatch && total
        ? `${completed != null ? completed : 0}/${total} · wave ${step.concurrency || input.concurrency || 5}`
        : isWait
          ? "joining background jobs…"
          : "running…")
    : failed
      ? "failed"
      : result?.stopped
        ? "stopped"
        : isWait && result
          ? `joined ${result.total ?? 0} · failed ${result.failed ?? 0}`
          : result?.background === true
            ? "running in background"
            : isBatch && result
            ? `ok ${result.ok_count ?? 0} · fail ${result.fail_count ?? 0}`
            : "done";
  // Live units from MultiChatSlot merge; after finish, fall back to result.results
  const liveUnits = step.units || [];
  const resultUnits =
    !isRunning && result?.results
      ? result.results.map((r, i) => {
          const joined = r.result || r;
          const ok = joined.ok ?? r.status === "done";
          const stopped = joined.stopped;
          return {
            agentId: joined.agentId || r.jobId || `res-${i}`,
            index: joined.index ?? r.index ?? i,
            description: joined.description || r.description || `unit ${i + 1}`,
            status: stopped ? "stopped" : ok ? "done" : "error",
            statusText: ok ? "done" : String(joined.error || r.error || joined.answer || "fail").slice(0, 80),
            answer: joined.answer,
            ok,
            children: [] as AgentToolProgress[],
          };
        })
      : [];
  const units = liveUnits.length ? liveUnits : resultUnits;
  // Nested tools: prefer parent.children; single spawn usually stores under units[].children (agentId set)
  const parentChildren = (step.children || []).filter((child) => child.name);
  const unitFlatChildren = units.flatMap((u) => (u.children || []).filter((c) => c.name));
  const liveChildren = parentChildren.length ? parentChildren : unitFlatChildren;
  // Multi single-spawn under one parent? if multiple units without batch flag, show unit rows
  const multiUnitSingle = !isBatch && units.length > 1;
  const answer = plainPreview(result?.answer?.trim() || result?.summary?.trim() || "", 20000);
  const answerPreview = answer ? plainPreview(answer, 280) : "";

  return (
    <div
      className={`tool-subagent ${isBatch || multiUnitSingle ? "is-batch" : ""} ${
        isRunning ? "is-live" : failed ? "is-fail" : "is-done"
      }`}
    >
      <div className="tool-subagent-head">
        <span className="sa-dot" aria-hidden />
        <span className="tool-subagent-title" title={desc}>
          {desc}
        </span>
        <span className="tool-subagent-mode">{mode}</span>
        {modelLabel ? (
          <span className="tool-subagent-mode" title={`Model: ${modelLabel}`}>
            {modelLabel}
          </span>
        ) : null}
        {(isBatch || multiUnitSingle) && (total || units.length) ? (
          <span className="tool-subagent-count">
            {completed != null && total
              ? `${completed}/${total}`
              : `${units.length || total || ""}`}
          </span>
        ) : null}
        <span className="tool-subagent-status">{statusText}</span>
        {(isBatch || multiUnitSingle) && units.length > 0 && (
          <button
            type="button"
            className="tool-subagent-toggle"
            onClick={() => setShowUnits((value) => !value)}
            aria-expanded={showUnits}
            title={showUnits ? "hide agents" : "show agents"}
          >
            {showUnits ? "hide" : "agents"}
          </button>
        )}
      </div>

      {/* Batch / multi-unit: intentionally collapsed so concurrent workers never
          take over the chat; explicit expansion exposes the live unit list. */}
      {(isBatch || multiUnitSingle) && units.length > 0 && showUnits && (
        <div className="tool-subagent-units">
          {(showAllUnits ? units : units.slice(0, 8)).map((unit, ui) => {
            const uRunning = unit.status === "running" || unit.status === "queued";
            const uFail = unit.status === "error" || unit.ok === false;
            const uDone = unit.status === "done" || unit.ok === true;
            const uChildren = (unit.children || []).filter((c) => c.name);
            return (
              <div
                key={unit.agentId || `u-${unit.index ?? ui}`}
                className={`tool-subagent-unit ${
                  uRunning ? "is-running" : uFail ? "is-fail" : uDone ? "is-done" : ""
                }`}
              >
                <div className="tool-subagent-unit-head">
                  <span className="sa-dot" aria-hidden />
                  <span className="tool-subagent-unit-idx">
                    #{(unit.index != null ? unit.index : ui) + 1}
                  </span>
                  <span className="tool-subagent-unit-title" title={unit.description || ""}>
                    {unit.description || `unit ${(unit.index ?? ui) + 1}`}
                  </span>
                  <span className="tool-subagent-unit-status">
                    {unit.statusText || unit.status || ""}
                  </span>
                </div>
                {uRunning && uChildren.length > 0 && (
                  <div className="tool-subagent-children">
                    {uChildren.slice(-3).map((child, ci) => (
                      <SubagentChildTool
                        key={child.toolCallId || `${child.name}-${uChildren.length - 3 + ci}`}
                        child={child}
                        unitLabel={unit.description || `unit ${(unit.index ?? ui) + 1}`}
                      />
                    ))}
                  </div>
                )}
                {!uRunning && (uDone || uFail) && (
                  <div className={`sa-done${uFail ? " is-fail" : ""}`}>
                    {uFail ? "✕ ошибка" : "✓ ответ получен"}
                    {uChildren.length ? ` · ${uChildren.length} шагов` : ""}
                  </div>
                )}
                {!uRunning && unit.answer && (
                  <div className="tool-subagent-unit-answer">{plainPreview(unit.answer, 180)}</div>
                )}
              </div>
            );
          })}
          {units.length > 8 && (
            <button
              type="button"
              className="tool-subagent-more"
              onClick={() => setShowAllUnits((v) => !v)}
            >
              {showAllUnits
                ? collapseUnits || "collapse units"
                : (allUnitsCount || "all {n} units").replace("{n}", String(units.length))}
            </button>
          )}
        </div>
      )}

      {/* Single spawn: nested tools + full ask cards (from children or unit[0]) */}
      {/* Single spawn: its newest calls appear one by one under the event while
          it runs (ask/OTP cards included); once done, one summary line. */}
      {!isBatch && !multiUnitSingle && isRunning && liveChildren.length > 0 && (
        <div className="tool-subagent-children">
          {liveChildren.slice(-3).map((child, index) => (
            <SubagentChildTool
              key={child.toolCallId || `${child.name}-${liveChildren.length - 3 + index}`}
              child={child}
              unitLabel={desc}
            />
          ))}
        </div>
      )}
      {!isBatch && !multiUnitSingle && !isRunning && result?.background !== true && (
        <div className={`sa-done${failed ? " is-fail" : ""}`}>
          {failed ? "✕ ошибка" : result?.stopped ? "■ остановлен" : "✓ ответ получен"}
          {liveChildren.length ? ` · ${liveChildren.length} шагов` : ""}
        </div>
      )}

      {!isRunning && answerPreview && (
        <div className="tool-subagent-answer">
          {expanded || answer.length <= 280 ? answer : answerPreview}
          {answer.length > 280 && (
            <button
              type="button"
              className="tool-subagent-more"
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? collapse || "collapse" : more || "more"}
            </button>
          )}
        </div>
      )}
    </div>
  );
});
export { SubagentCard };
