import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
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
import { CHAT_HISTORY_PAGE_SIZE, formatRelativeTime } from "./historical-tool-steps";


const ChatHistoryMenu: React.FC<{
  sessions: ChatSessionSummary[];
  rootPath: string | null;
  activeSessionId?: string | null;
  runningSessionIds?: Record<string, boolean>;
  onSelect: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
  onClose: () => void;
  title: string;
  emptyLabel: string;
  searchPlaceholder?: string;
  noResultsLabel?: string;
}> = ({ sessions, rootPath, activeSessionId, runningSessionIds = {}, onSelect, onDelete, onClose, title, emptyLabel, searchPlaceholder = "Search chats…", noResultsLabel = "No chats found" }) => {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ChatSessionPage>({
    sessions,
    page: 1,
    pageSize: CHAT_HISTORY_PAGE_SIZE,
    total: sessions.length,
    totalPages: Math.max(1, Math.ceil(sessions.length / CHAT_HISTORY_PAGE_SIZE)),
    query: "",
  });
  const [loading, setLoading] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", handleKey);
    const timer = window.setTimeout(() => searchRef.current?.focus(), 30);
    return () => { document.removeEventListener("keydown", handleKey); window.clearTimeout(timer); };
  }, [onClose]);

  useEffect(() => {
    const timer = window.setTimeout(() => setPage(1), 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const next = await window.lopster?.listChatSessionsPage?.(rootPath, {
          page,
          pageSize: CHAT_HISTORY_PAGE_SIZE,
          query,
        });
        if (!cancelled && next) setResult(next);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [rootPath, page, query]);

  const pageSessions = result.sessions;
  const isSearch = Boolean(query.trim());
  const goToPage = (next: number) => setPage(Math.min(Math.max(1, next), result.totalPages));

  return createPortal(
    <div className="chat-history-scrim animate-fade-in" style={{ zIndex: 200 }} onClick={onClose}>
      <div className="chat-history-modal chat-history-terminal" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <div className="chat-history-head">
          <div className="chat-history-head-main">
            <History className="chat-history-head-icon" />
            <div className="min-w-0">
              <div className="chat-history-title">history://sessions</div>
              <div className="chat-history-sub">{result.total} {result.total === 1 ? "chat" : "chats"} · page {result.page}/{result.totalPages}</div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="chat-history-close" aria-label="Close"><X className="w-3.5 h-3.5" /></button>
        </div>
        <div className="chat-history-command">$ sessions --page {result.page} --limit {CHAT_HISTORY_PAGE_SIZE}{isSearch ? ` --search ${query}` : ""}</div>
        <div className="chat-history-search">
          <Search className="chat-history-search-icon" />
          <input ref={searchRef} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={searchPlaceholder} className="chat-history-search-input" spellCheck={false} autoComplete="off" />
          {query ? <button type="button" className="chat-history-search-clear" onClick={() => { setQuery(""); searchRef.current?.focus(); }} aria-label="Clear"><X className="w-3 h-3" /></button> : null}
        </div>
        <div className="chat-history-list scrollbar-thin" aria-busy={loading}>
          {loading && pageSessions.length === 0 ? <div className="chat-history-empty"><span>loading history…</span></div> : result.total === 0 ? (
            <div className="chat-history-empty">{isSearch ? <><Search className="chat-history-empty-icon" /><span>{noResultsLabel}</span></> : <><History className="chat-history-empty-icon" /><span>{emptyLabel}</span></>}</div>
          ) : pageSessions.map((session, index) => {
            const running = Boolean(runningSessionIds[session.sessionId] || session.running);
            const active = session.sessionId === activeSessionId;
            return <div key={session.sessionId} className={`chat-history-row group ${active ? "is-active" : ""} ${running ? "is-running" : ""}`}>
              <button type="button" onClick={() => { onSelect(session.sessionId); onClose(); }} className="chat-history-row-main">
                <span className="chat-history-row-title-line"><span className="chat-history-index">{String((result.page - 1) * CHAT_HISTORY_PAGE_SIZE + index + 1).padStart(2, "0")}</span>{running ? <span className="chat-history-live" title="Running" /> : null}{active ? <span className="chat-history-active-mark" /> : null}<span className="chat-history-row-title">{session.title || "Untitled"}</span>{session.oneShot ? <span className="chat-history-badge">1-shot</span> : null}</span>
                <span className="chat-history-row-meta"><Clock className="chat-history-meta-icon" /><span>{running ? "running" : formatRelativeTime(session.updatedAt)}</span><span className="chat-history-meta-dot" /><span>{session.messageCount > 0 ? `${session.messageCount} msg${session.messageCount === 1 ? "" : "s"}` : "indexed"}</span></span>
              </button>
              <button type="button" onClick={(event) => { event.stopPropagation(); onDelete(session.sessionId); }} className="chat-history-delete" title="Delete" aria-label="Delete chat"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>;
          })}
        </div>
        <div className="chat-history-pager">
          <button type="button" onClick={() => goToPage(result.page - 1)} disabled={result.page <= 1 || loading}>← prev</button>
          <span>{loading ? "syncing…" : `${pageSessions.length} / ${result.total}`}</span>
          <button type="button" onClick={() => goToPage(result.page + 1)} disabled={result.page >= result.totalPages || loading}>next →</button>
        </div>
      </div>
    </div>,
    document.body
  );
};


const COPY_CHAT_ID_ERROR = "Could not copy the chat ID.";

const DUPLICATE_CHAT_NOT_FOUND = "Saved chat not found.";

const DUPLICATE_CHAT_INVALID_ID = "This saved chat ID is not a local chat.";

const DUPLICATE_CHAT_ERROR = "Could not create a copy.";
export { ChatHistoryMenu, COPY_CHAT_ID_ERROR, DUPLICATE_CHAT_NOT_FOUND, DUPLICATE_CHAT_INVALID_ID, DUPLICATE_CHAT_ERROR };
