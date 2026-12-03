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
import ChatMonoScroll, { type ChatMonoScrollHandle } from "../ui/ChatMonoScroll";
import { COPY_CHAT_ID_ERROR, DUPLICATE_CHAT_INVALID_ID, DUPLICATE_CHAT_NOT_FOUND, DUPLICATE_CHAT_ERROR } from "./chat-history-menu";


const ChatBookmarksModal: React.FC<{
  activeSessionId?: string | null;
  rootPath?: string | null;
  onRefreshSessions?: () => void;
  onSelectSession?: (sessionId: string) => void;
  onClose: () => void;
}> = ({ activeSessionId, rootPath, onRefreshSessions, onSelectSession, onClose }) => {
  const [bookmarks, setBookmarks] = useState<ChatBookmark[]>([]);
  const [name, setName] = useState("");
  const [chatId, setChatId] = useState(activeSessionId || "");
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Instant name search — filters the table as you type, no submit. */
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setBookmarks((await window.lopster?.listChatBookmarks?.()) || []);
    } catch {
      setNotice("Could not load saved chats.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (activeSessionId) setChatId(activeSessionId);
  }, [activeSessionId]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !chatId.trim()) {
      setNotice("Enter a chat name and ID.");
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await window.lopster?.saveChatBookmark?.({ name: name.trim(), chatId: chatId.trim() });
      setName("");
      await refresh();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save the chat.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (bookmarkId: string) => {
    try {
      await window.lopster?.deleteChatBookmark?.(bookmarkId);
      await refresh();
    } catch {
      setNotice("Could not delete the saved chat.");
    }
  };

  /** Query matches the name first; the chat id is matched too so a pasted id finds its row. */
  const filteredBookmarks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return bookmarks;
    return bookmarks.filter(
      (bookmark) =>
        bookmark.name.toLowerCase().includes(needle) ||
        String(bookmark.chatId || "").toLowerCase().includes(needle)
    );
  }, [bookmarks, query]);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  // Synchronous re-entry guard: two clicks in the same tick would both pass the state check.
  const duplicatingRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);

  useEffect(
    () => () => {
      aliveRef.current = false;
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  const copyChatId = async (bookmark: ChatBookmark) => {
    const value = bookmark.chatId?.trim() ?? "";
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setNotice(COPY_CHAT_ID_ERROR);
      return;
    }
    if (!aliveRef.current) return;
    setNotice((current) => (current === COPY_CHAT_ID_ERROR ? null : current));
    setCopiedId(bookmark.id);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1200);
  };

  const duplicate = async (bookmark: ChatBookmark) => {
    if (duplicatingRef.current) return;
    const sourceId = bookmark.chatId?.trim() ?? "";
    if (!sourceId) {
      setNotice(DUPLICATE_CHAT_INVALID_ID);
      return;
    }
    duplicatingRef.current = true;
    setDuplicatingId(bookmark.id);
    setNotice(null);
    try {
      const result = await window.lopster?.duplicateChatSession?.(rootPath ?? null, sourceId, { setActive: true });
      if (!result || !result.ok) {
        // write_failed carries a raw file-system message: log it, never show it in the UI.
        if (result && result.code === "write_failed") console.error("duplicate chat failed", result.error);
        if (aliveRef.current) {
          setNotice(
            result?.code === "not_found" ? DUPLICATE_CHAT_NOT_FOUND
              : result?.code === "invalid_id" || result?.code === "missing_id" ? DUPLICATE_CHAT_INVALID_ID
                : DUPLICATE_CHAT_ERROR
          );
        }
        return;
      }
      onRefreshSessions?.();
      onSelectSession?.(result.session.sessionId);
      onClose();
    } catch (error) {
      // The IPC error carries file-system paths and raw messages — keep them out of the UI.
      console.error("duplicate chat failed", error);
      if (aliveRef.current) setNotice(DUPLICATE_CHAT_ERROR);
    } finally {
      duplicatingRef.current = false;
      if (aliveRef.current) setDuplicatingId(null);
    }
  };

  /** Success line (neutral colour) — `notice` stays the error line. */
  const [info, setInfo] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const archive = async (bookmark: ChatBookmark) => {
    if (archivingId) return;
    const value = bookmark.chatId?.trim() ?? "";
    if (!value) return;
    setArchivingId(bookmark.id);
    setNotice(null);
    setInfo(null);
    try {
      const result = await window.lopster?.exportChatArchive?.(rootPath ?? null, [{ chatId: value, name: bookmark.name }]);
      if (!aliveRef.current || !result || result.canceled) return;
      if (!result.ok) {
        setNotice(result.code === "not_found" ? "Chat history for this ID was not found." : "Could not write the archive.");
        if (result.code === "write_failed") console.error("chat archive export failed", result.error);
        return;
      }
      setInfo(`Archived “${bookmark.name}” · ${result.messages ?? 0} messages → ${result.path}`);
    } catch (error) {
      console.error("chat archive export failed", error);
      if (aliveRef.current) setNotice("Could not write the archive.");
    } finally {
      if (aliveRef.current) setArchivingId(null);
    }
  };

  const importArchive = async () => {
    if (importing) return;
    setImporting(true);
    setNotice(null);
    setInfo(null);
    try {
      const result = await window.lopster?.importChatArchive?.(rootPath ?? null);
      if (!aliveRef.current || !result || result.canceled) return;
      await refresh();
      onRefreshSessions?.();
      const added = result.imported.filter((item) => item.status !== "already").length;
      const already = result.imported.length - added;
      const renamed = result.imported.filter((item) => item.status === "imported-new-id").length;
      if (result.imported.length) {
        setInfo(
          [
            `Imported ${added} chat${added === 1 ? "" : "s"} into Saved`,
            already ? `${already} already here` : "",
            renamed ? `${renamed} got a new ID (the original ID was taken)` : "",
          ]
            .filter(Boolean)
            .join(" · ")
        );
        // Highlight the imported rows so the ID can be copied right away.
        if (result.imported.length === 1) setQuery(result.imported[0].chatId);
      }
      if (result.errors.length) {
        setNotice(result.errors.map((item) => `${item.file ? `${item.file}: ` : ""}${item.error}`).join(" · "));
      }
    } catch (error) {
      console.error("chat archive import failed", error);
      if (aliveRef.current) setNotice("Could not import the archive.");
    } finally {
      if (aliveRef.current) setImporting(false);
    }
  };

  return createPortal(
    <div className="chat-history-scrim animate-fade-in" style={{ zIndex: 200 }} onClick={onClose}>
      <div className="chat-history-modal max-w-[660px]" role="dialog" aria-modal="true" aria-label="Saved chat IDs" onClick={(event) => event.stopPropagation()}>
        <div className="chat-history-head">
          <div className="chat-history-head-main">
            <Bookmark className="chat-history-head-icon" />
            <div className="min-w-0">
              <div className="chat-history-title">Saved chat IDs</div>
              <div className="chat-history-sub">Your personal chat reference table</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void importArchive()}
            disabled={importing}
            className="chat-bookmark-import-btn"
            title="Import chats from an archive (.json) into Saved"
            aria-busy={importing}
          >
            {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <ArchiveRestore className="w-3.5 h-3.5" aria-hidden />}
            <span>{importing ? "Importing…" : "Import"}</span>
          </button>
          <button type="button" onClick={onClose} className="chat-history-close" aria-label="Close">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={save} className="grid gap-2 border-b border-ink-100 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="What this chat is" className="chat-history-search-input rounded-lg border border-ink-200 px-3 py-2" maxLength={120} />
          <input value={chatId} onChange={(event) => setChatId(event.target.value)} placeholder="Chat ID" className="chat-history-search-input rounded-lg border border-ink-200 px-3 py-2 font-mono" maxLength={200} />
          <button type="submit" disabled={saving} className="chat-bookmark-save-btn">{saving ? "Saving…" : "Save"}</button>
        </form>
        {notice ? <div className="px-4 pt-3 text-xs text-status-err">{notice}</div> : null}
        {info ? <div className="chat-bookmark-info px-4 pt-3 text-xs" title={info}>{info}</div> : null}

        {bookmarks.length > 0 ? (
          <div className="chat-history-search chat-bookmarks-search">
            <Search className="chat-history-search-icon" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search saved chats by name"
              className="chat-history-search-input"
              spellCheck={false}
              autoComplete="off"
              aria-label="Search saved chats"
            />
            <span className="chat-bookmarks-count" aria-hidden>
              {filteredBookmarks.length}/{bookmarks.length}
            </span>
            {query ? (
              <button
                type="button"
                className="chat-history-search-clear"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
                aria-label="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            ) : null}
          </div>
        ) : null}

        <ChatMonoScroll className="chat-bookmarks-list">
          {bookmarks.length === 0 ? (
            <div className="chat-history-empty"><Bookmark className="chat-history-empty-icon" /><span>No chat IDs saved yet.</span></div>
          ) : filteredBookmarks.length === 0 ? (
            <div className="chat-history-empty"><Search className="chat-history-empty-icon" /><span>No saved chat matches “{query.trim()}”.</span></div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-ink-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-ink-50 text-ink-500"><tr><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Chat ID</th><th className="w-[140px] px-2 py-2" /></tr></thead>
                <tbody className="divide-y divide-ink-100">
                  {filteredBookmarks.map((bookmark) => <tr key={bookmark.id} className="hover:bg-ink-50/70"><td className="max-w-[180px] truncate px-3 py-2 font-medium text-ink-800" title={bookmark.name}>{bookmark.name}</td><td className="max-w-[240px] truncate px-3 py-2 font-mono text-ink-500" title={bookmark.chatId}>{bookmark.chatId}</td><td className="px-2 py-1"><div className="flex items-center justify-end gap-0.5"><button type="button" onClick={() => void copyChatId(bookmark)} disabled={!bookmark.chatId?.trim()} className={`chat-bookmark-copy${copiedId === bookmark.id ? " is-copied" : ""}`} title={copiedId === bookmark.id ? "Copied" : "Copy chat ID"} aria-label={copiedId === bookmark.id ? `Copied chat ID for ${bookmark.name}` : `Copy chat ID for ${bookmark.name}`}>{copiedId === bookmark.id ? <Check className="w-3.5 h-3.5" aria-hidden /> : <Copy className="w-3.5 h-3.5" aria-hidden />}</button><button type="button" onClick={() => void archive(bookmark)} disabled={!bookmark.chatId?.trim() || archivingId !== null} className={`chat-bookmark-copy${archivingId === bookmark.id ? " is-busy" : ""}`} aria-busy={archivingId === bookmark.id} title={archivingId === bookmark.id ? "Archiving…" : "Export chat history to an archive"} aria-label={archivingId === bookmark.id ? `Archiving ${bookmark.name}` : `Export ${bookmark.name} to an archive`}>{archivingId === bookmark.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Archive className="w-3.5 h-3.5" aria-hidden />}</button><button type="button" onClick={() => void duplicate(bookmark)} disabled={duplicatingId !== null} className={`chat-bookmark-copy${duplicatingId === bookmark.id ? " is-busy" : ""}`} aria-busy={duplicatingId === bookmark.id} title={duplicatingId === bookmark.id ? "Creating a copy…" : "Create a copy"} aria-label={duplicatingId === bookmark.id ? `Creating a copy of ${bookmark.name}` : `Create a copy of ${bookmark.name}`}>{duplicatingId === bookmark.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <CopyPlus className="w-3.5 h-3.5" aria-hidden />}</button><button type="button" onClick={() => void remove(bookmark.id)} className="chat-history-delete opacity-100" title="Delete saved chat" aria-label={`Delete ${bookmark.name}`}><Trash2 className="w-3.5 h-3.5" /></button></div></td></tr>)}
                </tbody>
              </table>
            </div>
          )}
        </ChatMonoScroll>
      </div>
    </div>,
    document.body
  );
};
export { ChatBookmarksModal };
