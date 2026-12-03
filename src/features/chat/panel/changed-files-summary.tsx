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
import { editFileHunks } from "./diff-preview";


const ChangedFilesSummary: React.FC<{ steps: AgentToolProgress[]; rootPath: string | null }> = ({ steps, rootPath }) => {
  const changes = useMemo(() => {
    const byPath = new Map<string, { additions: number; deletions: number }>();
    for (const step of steps) {
      if (step.type !== "tool_end" || !step.ok) continue;
      if (step.name !== "create_file" && step.name !== "edit_file") continue;
      const input = step.input && typeof step.input === "object" ? (step.input as Record<string, unknown>) : {};
      const filePath = typeof input.path === "string" ? input.path : "";
      if (!filePath) continue;
      const current = byPath.get(filePath) || { additions: 0, deletions: 0 };
      if (step.name === "create_file") {
        const content = typeof input.content === "string" ? input.content : "";
        const lines = content ? content.split(/\r?\n/) : [];
        current.additions += lines.length - (lines.length > 0 && lines[lines.length - 1] === "" ? 1 : 0);
      } else {
        for (const hunk of editFileHunks(input)) {
          const diff = computeLineDiff(hunk.oldText, hunk.newText);
          current.additions += diff.filter((line) => line.type === "add").length;
          current.deletions += diff.filter((line) => line.type === "remove").length;
        }
      }
      byPath.set(filePath, current);
    }
    return [...byPath.entries()].map(([path, stats]) => ({ path, ...stats }));
  }, [steps]);

  if (!changes.length) return null;
  const additions = changes.reduce((sum, item) => sum + item.additions, 0);
  const deletions = changes.reduce((sum, item) => sum + item.deletions, 0);
  const displayPath = (filePath: string) => {
    if (!rootPath) return filePath;
    const root = rootPath.replace(/[\\/]$/, "").replace(/\\/g, "/");
    const file = filePath.replace(/\\/g, "/");
    if (file.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return file.slice(root.length + 1);
    return filePath;
  };
  return (
    <div className="changed-files-summary" aria-label="Changed files">
      <div className="changed-files-title">
        {changes.length} Changed files
        <span className="changed-files-add">+{additions}</span>
        <span className="changed-files-del">-{deletions}</span>
      </div>
      <div className="changed-files-list">
        {changes.map((item) => (
          <div className="changed-file-row" key={item.path}>
            <span className="changed-file-path" title={item.path}>{displayPath(item.path)}</span>
            <span className="changed-files-add">+{item.additions}</span>
            <span className="changed-files-del">-{item.deletions}</span>
          </div>
        ))}
      </div>
    </div>
  );
};


type SubagentResult = {
  agentId?: string;
  description?: string;
  mode?: string;
  ok?: boolean;
  stopped?: boolean;
  answer?: string;
  total?: number;
  ok_count?: number;
  fail_count?: number;
  concurrency?: number;
  results?: Array<{
    agentId?: string;
    jobId?: string;
    description?: string;
    status?: "done" | "error" | "missing";
    ok?: boolean;
    stopped?: boolean;
    index?: number;
    answer?: string;
    error?: string;
    result?: {
      agentId?: string;
      index?: number;
      description?: string;
      ok?: boolean;
      stopped?: boolean;
      answer?: string;
      error?: string;
    };
  }>;
  summary?: string;
  /** Background spawn acknowledgement: scheduled, but not joined yet. */
  background?: boolean;
  /** wait_subagents aggregate result. */
  failed?: number;
};
export { ChangedFilesSummary };
export type { SubagentResult };
