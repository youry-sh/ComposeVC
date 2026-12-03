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
  Dices,
  Settings as SettingsIcon,
  Zap,
  CornerDownRight,
} from "lucide-react";


const COMPACT_SUMMARY_RE = /^\[Conversation summary — (\d+) earlier messages compacted\]\n([\s\S]*)$/;

const INPUT_MAX_HEIGHT = 160;

/** Delay before asking the model for a ghost continuation of the draft. */
const INLINE_HINT_DEBOUNCE_MS = 450;


const CHAT_WIDTH_KEY = "lopster-chat-width";

const CHAT_WIDTH_DEFAULT = 360;

const CHAT_WIDTH_MIN = 280;

const CHAT_WIDTH_MAX = 820;


/** Key of the per-chat scroll memory (one record per project + session). */
const chatScrollKey = (rootPath: string | null, sessionId: string | null): string =>
  `${rootPath || ""}\u0000${sessionId || ""}`;

/** Gap (px) under which the transcript counts as pinned to the newest turn. */
const STICK_TO_BOTTOM_GAP = 96;


function clampChatWidth(value: number): number {
  return Math.min(CHAT_WIDTH_MAX, Math.max(CHAT_WIDTH_MIN, Math.round(value)));
}


function loadChatWidth(): number {
  try {
    const raw = window.localStorage.getItem(CHAT_WIDTH_KEY);
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return clampChatWidth(parsed);
  } catch {
    /* ignore */
  }
  return CHAT_WIDTH_DEFAULT;
}


function saveChatWidth(width: number) {
  try {
    window.localStorage.setItem(CHAT_WIDTH_KEY, String(clampChatWidth(width)));
  } catch {
    /* ignore */
  }
}


/* ── Chat note ──────────────────────────────────────────────────────────────
   The store, its keys and its hues live in utils/chatNotes, because the left
   rail shows the same line for every panel and must read the same record. */

const CompactedSummaryCard: React.FC<{ count: string; summary: string }> = ({ count, summary }) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <button
      onClick={() => setExpanded((value) => !value)}
      className="w-full text-left rounded-lg border border-indigo-500/25 bg-indigo-500/[0.06] px-3 py-2 outline-none hover:bg-indigo-500/10 transition-colors"
    >
      <div className="flex items-center gap-2 text-[11px] font-medium text-indigo-300">
        <Layers className="w-3.5 h-3.5 flex-shrink-0" />
        <span>Compacted {count} earlier messages</span>
        <ChevronDown className={`w-3 h-3 ml-auto flex-shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
      </div>
      {expanded && (
        <div className="mt-2 text-[12px] leading-5 text-ink-700 whitespace-pre-wrap">{summary}</div>
      )}
    </button>
  );
};
export { COMPACT_SUMMARY_RE, INPUT_MAX_HEIGHT, INLINE_HINT_DEBOUNCE_MS, CHAT_WIDTH_KEY, CHAT_WIDTH_DEFAULT, CHAT_WIDTH_MIN, CHAT_WIDTH_MAX, chatScrollKey, STICK_TO_BOTTOM_GAP, clampChatWidth, loadChatWidth, saveChatWidth, CompactedSummaryCard };
