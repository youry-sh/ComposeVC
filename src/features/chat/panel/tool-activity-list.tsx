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
import { ToolActivityRow } from "./tool-activity-row";


const ToolActivityList: React.FC<{
  steps: AgentToolProgress[];
  more?: string;
  moreCount?: string;
  collapse?: string;
  collapseUnits?: string;
  allUnitsCount?: string;
  hideVisionPreviews?: boolean;
}> = React.memo(({ steps, more, moreCount, collapse, collapseUnits, allUnitsCount, hideVisionPreviews }) => {
  const visibleSteps = steps.filter((step) => step.name);
  if (visibleSteps.length === 0) return null;

  return (
    <div className="tool-stack">
      {visibleSteps.map((step, index) => (
        <ToolActivityRow
          key={`${step.toolCallId || step.name}-${index}`}
          step={step}
          more={more}
          moreCount={moreCount}
          collapse={collapse}
          collapseUnits={collapseUnits}
          allUnitsCount={allUnitsCount}
          hideVisionPreviews={hideVisionPreviews}
        />
      ))}
    </div>
  );
});


/** Prefer completed tool_end rows; fall back to unique named tools so the bar never vanishes. */
function collectHistoricalToolSteps(steps: AgentToolProgress[]): AgentToolProgress[] {
  if (!Array.isArray(steps) || steps.length === 0) return [];

  const ended = steps.filter(
    (step) =>
      step.name &&
      (step.type === "tool_end" || step.ok !== undefined || step.result !== undefined)
  );
  if (ended.length > 0) {
    // Dedupe by toolCallId (keep last), keep order of first appearance.
    const byId = new Map<string, AgentToolProgress>();
    const order: string[] = [];
    ended.forEach((step, index) => {
      const key = step.toolCallId || `${step.name}-${index}`;
      if (!byId.has(key)) order.push(key);
      byId.set(key, step);
    });
    return order.map((key) => byId.get(key)!);
  }

  // Fallback: unique named tool rows (e.g. only tool_start survived in history).
  const byId = new Map<string, AgentToolProgress>();
  const order: string[] = [];
  steps.forEach((step, index) => {
    if (!step.name) return;
    if (step.type === "assistant_text" || step.type === "todo_update" || step.type === "context_usage") {
      return;
    }
    const key = step.toolCallId || `${step.name}-${index}`;
    if (!byId.has(key)) order.push(key);
    byId.set(key, step);
  });
  return order.map((key) => byId.get(key)!);
}


/** "read ×5, edit ×13…" — the collapsed card says what the turn did. */
function toolKindSummary(steps: AgentToolProgress[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const step of steps) {
    const name = (step.name || "").replace(/_file$/, "");
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
}
export { ToolActivityList, collectHistoricalToolSteps, toolKindSummary };
