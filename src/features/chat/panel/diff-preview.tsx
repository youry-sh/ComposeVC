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
import { computeLineDiff } from "../../../utils/diff";


const DiffPreview: React.FC<{ oldText: string; newText: string }> = ({ oldText, newText }) => {
  const diff = useMemo(() => computeLineDiff(oldText, newText), [oldText, newText]);

  const preview = useMemo(() => {
    const contextRadius = 1;
    const rows: { line: (typeof diff)[number]; index: number }[] = [];
    const changed = new Uint8Array(diff.length);
    let added = 0;
    let removed = 0;
    let changedCount = 0;

    diff.forEach((line, index) => {
      if (line.type === "add") added += 1;
      if (line.type === "remove") removed += 1;
      if (line.type !== "same") {
        changedCount += 1;
        for (let cursor = Math.max(0, index - contextRadius); cursor <= Math.min(diff.length - 1, index + contextRadius); cursor += 1) {
          changed[cursor] = 1;
        }
      }
    });

    for (let index = 0; index < diff.length && rows.length < 28; index += 1) {
      if (changed[index]) rows.push({ line: diff[index], index });
    }

    const visibleChanged = rows.reduce(
      (count, row) => count + (row.line.type !== "same" ? 1 : 0),
      0,
    );
    return { rows, added, removed, hidden: changedCount - visibleChanged };
  }, [diff]);

  const { rows: visible, added, removed, hidden } = preview;

  return (
    <div className="tool-diff">
      <div className="tool-diff-meta">
        <span className="tool-diff-stat add">+{added}</span>
        <span className="tool-diff-stat del">−{removed}</span>
      </div>
      <div className="tool-diff-lines">
        {visible.map(({ line, index }) => {
          const kind = line.type === "add" ? "add" : line.type === "remove" ? "del" : "ctx";
          const mark = line.type === "add" ? "+" : line.type === "remove" ? "-" : " ";
          return (
            <div key={index} className={`tool-diff-line ${kind}`}>
              <span className="tool-diff-mark" aria-hidden>
                {mark}
              </span>
              <span className="tool-diff-text">{line.text || " "}</span>
            </div>
          );
        })}
        {hidden > 0 && <div className="tool-diff-more">  … {hidden} more</div>}
      </div>
    </div>
  );
};


/** Same rule ChangedFilesSummary uses: a successful create/edit with a path. */
function hasChangedFiles(steps: AgentToolProgress[]): boolean {
  return steps.some((step) => {
    if (step.type !== "tool_end" || !step.ok) return false;
    if (step.name !== "create_file" && step.name !== "edit_file") return false;
    const input = step.input && typeof step.input === "object" ? (step.input as Record<string, unknown>) : {};
    return typeof input.path === "string" && Boolean(input.path);
  });
}


/** edit_file hunks: the `edits[]` batch, or the single old_string/new_string pair. */
function editFileHunks(input: Record<string, unknown>): Array<{ oldText: string; newText: string }> {
  const raw = Array.isArray(input.edits) && input.edits.length ? (input.edits as unknown[]) : [input];
  return raw
    .map((hunk) => (hunk && typeof hunk === "object" ? (hunk as Record<string, unknown>) : {}))
    .filter((hunk) => typeof hunk.old_string === "string" && typeof hunk.new_string === "string")
    .map((hunk) => ({ oldText: hunk.old_string as string, newText: hunk.new_string as string }));
}
export { DiffPreview, hasChangedFiles, editFileHunks };
