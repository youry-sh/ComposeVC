import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import {
  Archive,
  ArchiveRestore,
  Bookmark,
  Bot,
  BrainCircuit,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Globe,
  History,
  ImagePlus,
  Layers,
  ListPlus,
  BookOpen,
  Loader2,
  LockKeyhole,
  Paperclip,
  PenLine,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Square,
  Sparkles,
  Trash2,
  X,
  Clock,
  Settings as SettingsIcon,
  Zap,
  CornerDownRight,
} from "lucide-react";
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


const CompactionBanner: React.FC<{ info: CompactionInfo; label: string; msgsSavedTokens?: string }> = ({
  info,
  label,
  msgsSavedTokens,
}) => {
  const saved = Math.max(info.tokensBefore - info.tokensAfter, 0);
  const suffix = (msgsSavedTokens || " · {msgs} msgs · saved ~{tokens} tokens")
    .replace("{msgs}", String(info.removedCount))
    .replace("{tokens}", saved.toLocaleString());
  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 w-[calc(100%-24px)] -translate-x-1/2 animate-fade-in">
      <div className="flex items-center gap-2 rounded-lg border border-ink-200 bg-ink-100/95 px-3 py-2 shadow-menu backdrop-blur-sm">
        <Sparkles className="w-3.5 h-3.5 flex-shrink-0 text-ink-700" />
        <div className="min-w-0 text-[11px] text-ink-800">
          <span className="font-medium text-ink-950">{label}</span>
          <span className="text-ink-600">{suffix}</span>
        </div>
      </div>
    </div>
  );
};


/** Console-style tool ids (raw snake_case preferred over human titles). */
const TOOL_META: Record<string, { label: string }> = {
  read_file: { label: "read_file" },
  edit_file: { label: "edit_file" },
  create_file: { label: "create_file" },
  list_dir: { label: "list_dir" },
  glob: { label: "glob" },
  bash: { label: "bash" },
  bash_read: { label: "bash_read" },
  wsl: { label: "wsl" },
  compact_history: { label: "compact_history" },
  todo: { label: "todo" },
  web_search: { label: "web_search" },
  web_fetch: { label: "web_fetch" },
  http: { label: "http" },
  freeserp: { label: "freeserp" },
  ask_user: { label: "ask_user" },
  demo_design: { label: "demo_design" },
  ask_otp: { label: "ask_otp" },
  spawn_subagent: { label: "spawn_subagent" },
  spawn_subagent_batch: { label: "spawn_subagent_batch" },
  restore_backup: { label: "restore_backup" },
  timezone: { label: "timezone" },
};


/** Prefer raw tool id for console look; fall back to snake-ish unknown names. */
function humanizeToolName(name?: string): string {
  const raw = String(name || "").trim();
  if (!raw) return "tool";
  return raw.replace(/\s+/g, "_");
}


function getToolMeta(name?: string): { label: string } {
  if (name && TOOL_META[name]) return TOOL_META[name];
  return { label: humanizeToolName(name) };
}


/** Display path for console lines — keep relative feel, don't dump huge absolutes mid-line. */
function consolePath(p?: string): string {
  if (!p) return "";
  const s = String(p).replace(/\\/g, "/");
  // Prefer last 3 segments if absolute-looking
  if (/^[A-Za-z]:\//.test(s) || s.startsWith("/")) {
    const parts = s.split("/").filter(Boolean);
    if (parts.length > 3) return parts.slice(-3).join("/");
  }
  return s;
}


/** Stats for console body under $ read_file — prefers returned slice size over full totalLines. */
function extractReadFileStats(result: unknown): {
  returnedLines: number;
  totalLines: number;
  truncated: boolean;
} {
  const empty = { returnedLines: 0, totalLines: 0, truncated: false };
  if (result == null) return empty;
  if (typeof result === "object" && !Array.isArray(result)) {
    const rec = result as Record<string, unknown>;
    const totalLines =
      typeof rec.totalLines === "number" && Number.isFinite(rec.totalLines)
        ? Math.max(0, Math.floor(rec.totalLines))
        : 0;
    let returnedLines =
      typeof rec.returnedLines === "number" && Number.isFinite(rec.returnedLines)
        ? Math.max(0, Math.floor(rec.returnedLines))
        : 0;
    if (!returnedLines && typeof rec.content === "string") {
      returnedLines = rec.content.split(/\r?\n/).length || 0;
    }
    // Older results: only totalLines (full read) → treat as returned = total
    if (!returnedLines && totalLines) returnedLines = totalLines;
    const truncated =
      rec.truncated === true ||
      (totalLines > 0 && returnedLines > 0 && returnedLines < totalLines);
    return { returnedLines, totalLines, truncated };
  }
  if (typeof result === "string") {
    const totalM = result.match(/totalLines["\s:]+(\d+)/i);
    const retM = result.match(/returnedLines["\s:]+(\d+)/i);
    const totalLines = totalM ? parseInt(totalM[1], 10) || 0 : 0;
    const returnedLines = retM ? parseInt(retM[1], 10) || 0 : totalLines;
    const truncated = /truncated:\s*true/i.test(result) || (totalLines > 0 && returnedLines < totalLines);
    return { returnedLines, totalLines, truncated };
  }
  return empty;
}
export { CompactionBanner, TOOL_META, humanizeToolName, getToolMeta, consolePath, extractReadFileStats };
