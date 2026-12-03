import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import AsciiLogo from "../../hub/AsciiLogo";
import SubagentBar from "../ui/SubagentBar";
import SkillScoutBar, { type SkillScoutView } from "../ui/SkillScoutBar";
import MemoryDigBar, { type MemoryDigView } from "../ui/MemoryDigBar";
import ComposerLevers from "../ui/ComposerLevers";
import SkillMentionMenu, { type SkillMentionOption } from "../ui/SkillMentionMenu";
import MiniAgentRail from "../../mini-agents/MiniAgentRail";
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
  Zap,
  CornerDownRight,
  Ellipsis,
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
import ContextRing from "../ui/ContextRing";
import McpConnector from "../../mcp/McpConnector";
import { ThinkingIndicator } from "../ui/ThinkingIndicator";
import { StudioThinkingIndicator } from "../../studio/StudioThinkingIndicator";
import ChatMonoScroll, { type ChatMonoScrollHandle } from "../ui/ChatMonoScroll";
import ModelPicker from "../ui/ModelPicker";
import ReasoningEffortSlider from "../ui/ReasoningEffortSlider";
import {
  DEFAULT_REASONING_EFFORT,
  supportsReasoningEffort,
} from "../../../utils/reasoningEffort";
import WorkTimer from "../../coding/WorkTimer";
import BackgroundTasks from "../../coding/BackgroundTasks";
import MarkdownContent from "../../../shared/markdown/MarkdownContent";
import { INSERT_APPLIED_EVENT, INSERT_INPUT_EVENT, InsertChatInputDetail } from "../../../utils/mouseSnippets";
import {
  CHAT_FILE_ACCEPT,
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_MAX_FILES,
  CHAT_FILE_MAX_TEXT_CHARS,
  CHAT_FILE_MAX_TOTAL_CHARS,
  ChatFileAttachment,
  buildAttachedFilesBlock,
  buildSkillContextBlock,
  chatFileKind,
  decodeTextBuffer,
  formatFileSize,
  isImageFile,
  isSupportedChatFile,
  splitAttachedFiles,
} from "../../../utils/chatAttachments";
import {
  CHAT_LABEL_MAX,
  ChatNote,
  chatNoteKey,
  chatNoteTint,
  pickChatNoteHue,
  readChatNotes,
  writeChatNotes,
} from "../../../utils/chatNotes";
import { chatPanelHotkeyRoots, resolveActiveChatPanelRoot } from "./live-timeline-item";
import { CompactionBanner } from "./compaction-banner";
import { hasChangedFiles } from "./diff-preview";
import { ChangedFilesSummary } from "./changed-files-summary";
import { TurnStatsBar } from "./format-duration";
import { ToolActivityList } from "./tool-activity-list";
import { HistoricalToolSteps } from "./historical-tool-steps";
import { ChatHistoryMenu } from "./chat-history-menu";
import { ChatBookmarksModal } from "./chat-bookmarks-modal";
import { AutoInsertModal } from "./auto-insert-modal";
import { InstructionsModal } from "./instructions-modal";
import { TodoPanel } from "./todo-panel";
import { loadChatWidth, chatScrollKey, STICK_TO_BOTTOM_GAP, clampChatWidth, saveChatWidth, INPUT_MAX_HEIGHT, INLINE_HINT_DEBOUNCE_MS, CHAT_WIDTH_MIN, CHAT_WIDTH_MAX, COMPACT_SUMMARY_RE, CompactedSummaryCard } from "./compact-summary-re";
import { ChatImageThumbs, MessageActions } from "./message-actions";
import { ChatFileChips } from "./chat-file-chips";
import { MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_BYTES, ChatImageLightbox } from "./chat-image-lightbox";
import { filesToChatImages, timelineStamp } from "./prepare-chat-image";
import type { ChatPanelProps } from "./chat-panel-props";


const ChatPanel: React.FC<ChatPanelProps> = ({
  composerTopSlot,
  composerBottomSlot,
  studioVariant = false,
  messages,
  thinking,
  toolActivity = [],
  liveVisionImages = [],
  assistantDrafts = [],
  liveTimeline = [],
  thinkingDraft = null,
  messageQueue = [],
  onRemoveQueuedMessage,
  onInjectQueuedMessage,
  onEditQueuedMessage,
  onClearMessageQueue,
  statusLabel,
  usedTokens,
  contextLimit,
  compacting,
  compactionBanner,
  compactNotice,
  onCompact,
  sessions,
  activeSessionId,
  runningSessionIds = {},
  onNewChat,
  onCopySession,
  onPasteSession,
  onSelectSession,
  onDeleteSession,
  oneShotEnabled = false,
  onToggleOneShot,
  skillScoutEnabled = false,
  skillScout = null,
  onDismissSkillScout,
  onToggleSkillScout,
  memoryDig = null,
  onDismissMemoryDig,
  memoryLeverEnabled = false,
  onToggleMemoryLever,
  memoryDigMinutes = 1,
  onChangeMemoryDigMinutes,
  confirmOnMemory = false,
  onToggleConfirmOnMemory,
  pendingSendMemory = null,
  onSendPendingWithMemory,
  onSendPendingWithoutMemory,
  onDiscardPendingSend,
  compactLeverEnabled = false,
  onToggleCompactLever,
  compactTokens = 312_000,
  onChangeCompactTokens,
  onRefreshSessions,
  autoInsertEnabled,
  autoInsertMessages,
  autoInsertMessageEnabled = [],
  onToggleAutoInsert,
  onToggleAutoInsertMessage,
  onAddAutoInsertMessage,
  onRemoveAutoInsertMessage,
  agentTodos,
  rootPath,
  sessionRoot = null,
  providers,
  models,
  selectedModelId,
  inlineHint,
  onSelectModel,
  reasoningEffort = DEFAULT_REASONING_EFFORT,
  onSelectReasoningEffort,
  onSend,
  onStop,
  labels,
  fill = false,
  slotIndex,
  panelId = null,
  emptyLogo = null,
}) => {
  const selectedEffortModel = useMemo(
    () => models.find((model) => model.id === selectedModelId) || null,
    [models, selectedModelId]
  );
  const effortModelProvider = useMemo(
    () =>
      providers.find((provider) => provider.id === selectedEffortModel?.providerId) || null,
    [providers, selectedEffortModel]
  );
  // DeepSeek only: other providers never receive an effort parameter they do
  // not understand, so the control simply is not offered for them.
  const showEffortSlider =
    Boolean(onSelectReasoningEffort) &&
    supportsReasoningEffort(selectedEffortModel, effortModelProvider);

  const miniAgentPanelRef = useRef(`mini-panel-${Math.random().toString(36).slice(2, 10)}`);
  const miniAgentPanelKey = panelId || miniAgentPanelRef.current;

  const [input, setInput] = useState("");
  const [pendingImages, setPendingImages] = useState<ChatImageAttachment[]>([]);
  /** Text files attached to this chat (dropped from Explorer or picked). */
  const [pendingFiles, setPendingFiles] = useState<ChatFileAttachment[]>([]);
  /** Shown above the composer when some dropped files were refused. */
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  /** True while OS files are dragged over THIS chat panel. */
  const [dragActive, setDragActive] = useState(false);
  const [lightbox, setLightbox] = useState<{ images: ChatImageAttachment[]; index: number } | null>(
    null
  );
  /** Queue item currently being edited inline (id → draft text). */
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
  const [editingQueueText, setEditingQueueText] = useState("");
  /** Attachment blocks kept out of the inline editor and put back on save. */
  const [editingQueueBlocks, setEditingQueueBlocks] = useState("");
  /** Queue item whose text was just copied (id → brief checkmark). */
  const [copiedQueueId, setCopiedQueueId] = useState<string | null>(null);
  const copiedTimer = useRef<number | null>(null);
  const handleCopyQueued = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      /* clipboard unavailable — ignore */
    }
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    setCopiedQueueId(id);
    copiedTimer.current = window.setTimeout(() => setCopiedQueueId(null), 1200);
  };
  /** Newest text chunk of the running turn — the one that stays in the chat. */
  const lastLiveTextId = useMemo(() => {
    for (let index = liveTimeline.length - 1; index >= 0; index -= 1) {
      const item = liveTimeline[index];
      if (item.kind === "text") return item.id;
    }
    return null;
  }, [liveTimeline]);
  const hasLiveTimelineText = lastLiveTextId !== null;

  /** Live sub-agent tally for the compact bar above the composer. */
  const subagentLive = useMemo(() => {
    let running = 0;
    let done = 0;
    let total = 0;
    for (const step of toolActivity) {
      if (step.name !== "spawn_subagent" && step.name !== "spawn_subagent_batch") continue;
      const units = step.units && step.units.length ? step.units : null;
      if (units) {
        for (const unit of units) {
          total += 1;
          const s = String(unit.status || "").toLowerCase();
          if (s === "done" || s === "stopped" || s === "error") done += 1;
          else running += 1;
        }
      } else {
        total += 1;
        const s = String(step.status || "").toLowerCase();
        if (s === "done" || s === "stopped" || s === "error") done += 1;
        else running += 1;
      }
    }
    return { running, done, total };
  }, [toolActivity]);

  /** Anything sitting between the transcript and the composer (queue, banners…). */
  const hasComposerContext =
    Boolean(skillScout) ||
    Boolean(memoryDig) ||
    subagentLive.running > 0 ||
    messageQueue.length > 0 ||
    Boolean(compactionBanner) ||
    Boolean(attachNotice);

  const latestAssistantDraft = assistantDrafts.length > 0
    ? assistantDrafts[assistantDrafts.length - 1]
    : "";
  const [showModelMenu, setShowModelMenu] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [chatBookmarksModalOpen, setChatBookmarksModalOpen] = useState(false);
  /** Per-chat levers modal (gear in the header). */
  const [autoInsertModalOpen, setAutoInsertModalOpen] = useState(false);
  const [instructionsModalOpen, setInstructionsModalOpen] = useState(false);
  const [hasProjectInstructions, setHasProjectInstructions] = useState(false);
  /** This panel runs its own project instructions instead of the shared file. */
  const [panelIsolation, setPanelIsolation] = useState(false);
  /* Hand-written note under the header — persists per chat, not per panel. */
  const noteTarget = useMemo(
    () => chatNoteKey(rootPath, activeSessionId, slotIndex),
    [rootPath, activeSessionId, slotIndex]
  );
  const [chatNote, setChatNote] = useState<ChatNote | null>(() => {
    const { key } = chatNoteKey(rootPath, activeSessionId, slotIndex);
    return readChatNotes()[key] || null;
  });
  const [noteEditing, setNoteEditing] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const noteKeyRef = useRef(noteTarget);
  const [chatWidth, setChatWidth] = useState(loadChatWidth);
  const [isResizing, setIsResizing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Ghost continuation of the composer draft — Tab inserts it verbatim. */
  const [hint, setHint] = useState<{ text: string; caret: number; draft: string } | null>(null);
  /** Caret offset the suggestion belongs to (kept in sync with the textarea). */
  const [caretPos, setCaretPos] = useState(0);
  /** `@skill` completion: offset of the `@` and the text typed after it. */
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [mentionOptions, setMentionOptions] = useState<SkillMentionOption[]>([]);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionLoading, setMentionLoading] = useState(false);
  const mentionSeqRef = useRef(0);
  const hintTimerRef = useRef<number | null>(null);
  const hintSeqRef = useRef(0);
  const hintOverlayRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  /** Latest pending files — the async drop handler reads it between awaits. */
  const pendingFilesRef = useRef<ChatFileAttachment[]>([]);
  const attachNoticeTimer = useRef<number | null>(null);
  /** Debounced hide for the drop overlay (dragleave flicker). */
  const dragHideTimer = useRef<number | null>(null);
  /** Root of this chat column — used so mouse/hotkey insert only hits the active panel */
  const panelRootRef = useRef<HTMLDivElement>(null);
  /** Insert broadcasts already applied here (targeted sends can be retried). */
  const handledInsertIdsRef = useRef<Set<string>>(new Set());
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<ChatMonoScrollHandle>(null);
  const stickToBottomRef = useRef(true);
  const chatWidthRef = useRef(chatWidth);
  /** Previously sent composer texts (oldest → newest). ArrowUp/Down like a shell. */
  const inputHistoryRef = useRef<string[]>([]);
  /** -1 = live draft; 0..n-1 = browsing history */
  const historyIndexRef = useRef(-1);
  /** Draft saved when user first presses ArrowUp from live input */
  const draftBeforeHistoryRef = useRef("");

  useEffect(() => {
    chatWidthRef.current = chatWidth;
  }, [chatWidth]);

  // --- Per-chat scroll memory ------------------------------------------------
  // The transcript must reopen where the user left it (stored in electron
  // userData, one record per project + chat), never at the first message.
  const scrollTargetRef = useRef<{ rootPath: string | null; sessionId: string | null }>({
    rootPath: rootPath || null,
    sessionId: activeSessionId || null,
  });
  const scrollKeyRef = useRef<string>("");
  const scrollMountedRef = useRef(false);
  const scrollPositionRef = useRef<{ top: number; atBottom: boolean }>({ top: 0, atBottom: true });
  /** False until a real measurement exists — a default 0/true must never overwrite a saved spot. */
  const scrollPositionValidRef = useRef(false);
  const scrollSaveTimerRef = useRef<number | null>(null);
  const scrollRestoreRef = useRef<{
    key: string;
    top: number;
    atBottom: boolean;
    loaded: boolean;
    applied: boolean;
    tries: number;
  } | null>(null);
  /** Bumped once the stored position for the current chat arrives. */
  const [scrollRestoreTick, setScrollRestoreTick] = useState(0);

  const flushScrollPosition = useCallback(() => {
    if (scrollSaveTimerRef.current) {
      window.clearTimeout(scrollSaveTimerRef.current);
      scrollSaveTimerRef.current = null;
    }
    const target = scrollTargetRef.current;
    if (!target.sessionId || !scrollPositionValidRef.current) return;
    void window.lopster?.saveChatScrollState?.(target.rootPath, target.sessionId, {
      top: Math.max(0, Math.round(scrollPositionRef.current.top)),
      atBottom: scrollPositionRef.current.atBottom,
    });
  }, []);

  const scheduleScrollSave = useCallback(() => {
    const pending = scrollRestoreRef.current;
    // Programmatic restoration is not user intent — never let it rewrite the record.
    if (pending && !pending.applied) return;
    if (!scrollTargetRef.current.sessionId) return;
    if (scrollSaveTimerRef.current) window.clearTimeout(scrollSaveTimerRef.current);
    scrollSaveTimerRef.current = window.setTimeout(() => {
      scrollSaveTimerRef.current = null;
      flushScrollPosition();
    }, 320);
  }, [flushScrollPosition]);

  /** Sending / retrying means "follow the newest turn" from here on. */
  const markPinnedToBottom = useCallback(() => {
    const pending = scrollRestoreRef.current;
    if (pending && !pending.applied) {
      pending.atBottom = true;
      pending.applied = true;
    }
    stickToBottomRef.current = true;
  }, []);

  // Project/chat switch: store the position of the chat being left, then queue
  // the restore for the new one.
  useEffect(() => {
    const sessionId = activeSessionId || null;
    const key = chatScrollKey(rootPath || null, sessionId);
    if (scrollMountedRef.current && key === scrollKeyRef.current) return;
    if (scrollMountedRef.current) flushScrollPosition();
    scrollMountedRef.current = true;
    scrollKeyRef.current = key;
    scrollTargetRef.current = { rootPath: rootPath || null, sessionId };
    scrollPositionRef.current = { top: 0, atBottom: true };
    scrollPositionValidRef.current = false;
    if (!sessionId) {
      scrollRestoreRef.current = null;
      return;
    }
    // Until the stored value arrives, behave as before: follow the newest turn.
    const pending = { key, top: 0, atBottom: true, loaded: false, applied: false, tries: 0 };
    scrollRestoreRef.current = pending;
    let cancelled = false;
    let fallback = 0;
    const finish = () => {
      if (cancelled) return;
      const current = scrollRestoreRef.current;
      if (!current || current.key !== key) return;
      current.loaded = true;
      setScrollRestoreTick((tick) => tick + 1);
    };
    const getter = window.lopster?.getChatScrollState;
    if (!getter) {
      finish();
      return () => {
        cancelled = true;
      };
    }
    // Never block the view on a slow/unavailable main process.
    fallback = window.setTimeout(finish, 900);
    void getter(rootPath || null, sessionId)
      .then((saved) => {
        if (cancelled) return;
        const current = scrollRestoreRef.current;
        if (!current || current.key !== key || current.applied) return;
        if (saved) {
          current.atBottom = saved.atBottom === true;
          const top = Number(saved.top);
          current.top = Number.isFinite(top) && top > 0 ? top : 0;
        }
      })
      .catch(() => {
        /* keep the pinned default */
      })
      .finally(() => {
        if (fallback) window.clearTimeout(fallback);
        finish();
      });
    return () => {
      cancelled = true;
      if (fallback) window.clearTimeout(fallback);
    };
  }, [rootPath, activeSessionId, flushScrollPosition]);

  // Applies the remembered position once the transcript has real height. Panels
  // can mount hidden (inactive column), so retries + ResizeObserver keep trying.
  useEffect(() => {
    const pending = scrollRestoreRef.current;
    if (!pending || pending.applied || !pending.loaded) return;
    const sessionId = activeSessionId || null;
    if (!sessionId) return;
    const key = chatScrollKey(rootPath || null, sessionId);
    if (pending.key !== key) return;
    const viewport = messagesScrollRef.current?.getViewport();
    if (!viewport) return;

    let cancelled = false;
    let retryTimer = 0;
    let resizeTimer = 0;
    let raf = 0;

    function retry() {
      const current = scrollRestoreRef.current;
      if (cancelled || !current || current.applied) return;
      if (current.tries >= 12) return; // stop the timer chain; ResizeObserver still covers us
      current.tries += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = 0;
        raf = window.requestAnimationFrame(apply);
      }, 40 + current.tries * 25);
    }

    function apply() {
      if (cancelled) return;
      const current = scrollRestoreRef.current;
      if (!current || current.key !== key || current.applied) return;
      const node = messagesScrollRef.current?.getViewport();
      if (!node) return;
      const maxOffset = Math.max(0, node.scrollHeight - node.clientHeight);
      if (current.atBottom) {
        // Hidden panel (height 0) cannot be scrolled — wait until it is laid out.
        if (node.clientHeight <= 0) {
          retry();
          return;
        }
        current.applied = true;
        stickToBottomRef.current = true;
        messagesScrollRef.current?.scrollToBottom({ smooth: false });
        scrollPositionRef.current = { top: maxOffset, atBottom: true };
        scrollPositionValidRef.current = true;
        return;
      }
      // A stored mid-transcript spot is only meaningful once real turns are rendered.
      if (messages.length === 0) {
        retry();
        return;
      }
      if (maxOffset <= 0) {
        // Short transcript: top and bottom are the same spot.
        current.applied = true;
        stickToBottomRef.current = true;
        node.scrollTop = 0;
        scrollPositionRef.current = { top: 0, atBottom: true };
        scrollPositionValidRef.current = true;
        return;
      }
      const target = Math.min(Math.max(0, current.top), maxOffset);
      node.scrollTop = target;
      if (Math.abs(node.scrollTop - target) > 2) {
        retry();
        return;
      }
      current.applied = true;
      stickToBottomRef.current = false;
      scrollPositionRef.current = { top: node.scrollTop, atBottom: false };
      scrollPositionValidRef.current = true;
    }

    apply();
    raf = window.requestAnimationFrame(apply);

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (cancelled) return;
            if (resizeTimer) window.clearTimeout(resizeTimer);
            resizeTimer = window.setTimeout(() => {
              resizeTimer = 0;
              apply();
            }, 40);
          })
        : null;
    ro?.observe(viewport);
    if (viewport.firstElementChild) ro?.observe(viewport.firstElementChild);

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (resizeTimer) window.clearTimeout(resizeTimer);
      if (raf) window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [messages, activeSessionId, rootPath, scrollRestoreTick]);

  // Per-chat scroll memory: persist on scroll and when the terminal goes away.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushScrollPosition();
    };
    window.addEventListener("pagehide", flushScrollPosition);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flushScrollPosition);
      document.removeEventListener("visibilitychange", onHide);
      flushScrollPosition();
    };
  }, [flushScrollPosition]);

  // Kept as a plain scroll listener (not via ChatMonoScroll's onAtBottomChange) so the flag
  // updates synchronously inside the scroll event — a streaming append can never pin the
  // view right after the user scrolled up.
  useEffect(() => {
    const viewport = messagesScrollRef.current?.getViewport();
    if (!viewport) return;
    let wasHidden = viewport.clientHeight <= 0;
    let restoreRaf = 0;

    const onScroll = () => {
      // Hidden tabs/panes (display: none) report 0x0 geometry and reset scrollTop to 0;
      // ignore those synthetic events so we never lose stickToBottom or saved scrollTop.
      if (viewport.clientHeight <= 0 || viewport.scrollHeight <= 0) return;
      const gap = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      stickToBottomRef.current = gap < STICK_TO_BOTTOM_GAP;
      const pending = scrollRestoreRef.current;
      if (pending && !pending.applied) return;
      scrollPositionRef.current = { top: viewport.scrollTop, atBottom: gap < STICK_TO_BOTTOM_GAP };
      scrollPositionValidRef.current = true;
      scheduleScrollSave();
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    // When returning to this tab/slot from display: none, Chromium resets scrollTop to 0.
    // Restore the live bottom (running tools) or the previous reading position immediately.
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const hiddenNow = viewport.clientHeight <= 0;
            if (hiddenNow) {
              wasHidden = true;
              return;
            }
            if (!wasHidden) return;
            wasHidden = false;
            const pending = scrollRestoreRef.current;
            if (pending && !pending.applied) return;
            const restore = () => {
              if (viewport.clientHeight <= 0) return;
              if (stickToBottomRef.current || scrollPositionRef.current.atBottom) {
                stickToBottomRef.current = true;
                messagesScrollRef.current?.scrollToBottom({ smooth: false });
              } else if (scrollPositionValidRef.current) {
                const maxOffset = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
                viewport.scrollTop = Math.min(Math.max(0, scrollPositionRef.current.top), maxOffset);
              }
            };
            restore();
            if (restoreRaf) window.cancelAnimationFrame(restoreRaf);
            restoreRaf = window.requestAnimationFrame(restore);
          })
        : null;
    ro?.observe(viewport);

    return () => {
      viewport.removeEventListener("scroll", onScroll);
      if (restoreRaf) window.cancelAnimationFrame(restoreRaf);
      ro?.disconnect();
    };
  }, [scheduleScrollSave]);

  useEffect(() => {
    // A restore still owns the viewport — auto-follow must not fight it. An empty
    // transcript has nothing to restore yet, so following stays allowed there.
    const pending = scrollRestoreRef.current;
    if (pending && !pending.applied && messages.length > 0) return;
    if (!stickToBottomRef.current) return;
    const pin = () => messagesScrollRef.current?.scrollToBottom({ smooth: false });
    pin();
    const t1 = window.setTimeout(pin, 16);
    const t2 = window.setTimeout(pin, 80);
    const t3 = window.setTimeout(pin, 180);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [messages, toolActivity, assistantDrafts, liveTimeline, thinking, agentTodos]);

  useEffect(() => {
    let cancelled = false;
    if (!rootPath) {
      setHasProjectInstructions(false);
      setPanelIsolation(false);
      return;
    }
    window.lopster?.readInstructions(rootPath, panelId || null).then((data) => {
      if (cancelled) return;
      // `project` is already the effective text for this panel (isolated or shared).
      setHasProjectInstructions(Boolean(String(data?.project || "").trim()));
      setPanelIsolation(data?.isolated === true);
    });
    return () => {
      cancelled = true;
    };
  }, [rootPath, panelId, instructionsModalOpen]);

  const startChatResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = chatWidthRef.current;
    setIsResizing(true);

    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const onMove = (moveEvent: PointerEvent) => {
      // Drag left edge leftward → wider chat
      const next = clampChatWidth(startWidth + (startX - moveEvent.clientX));
      chatWidthRef.current = next;
      setChatWidth(next);
    };

    const onUp = () => {
      setIsResizing(false);
      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      saveChatWidth(chatWidthRef.current);
      try {
        handle.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    };

    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Register this column so global hotkeys/insert pick exactly ONE MultiIDE panel.
  useEffect(() => {
    const el = panelRootRef.current;
    if (!el) return;
    const id = panelId || `panel-${Math.random().toString(36).slice(2, 9)}`;
    chatPanelHotkeyRoots.set(id, el);
    return () => {
      chatPanelHotkeyRoots.delete(id);
    };
  }, [panelId]);

  /** True only for the single active MultiIDE column (hover → focus). Never all 4. */
  const isActiveChatPanel = useCallback((): boolean => {
    const root = panelRootRef.current;
    if (!root) return false;
    return resolveActiveChatPanelRoot() === root;
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.code === "KeyL") {
        // Only focus the active MultiIDE column (or the single side chat)
        if (!isActiveChatPanel()) return;
        event.preventDefault();
        event.stopPropagation();
        inputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleShortcut, true);
    return () => window.removeEventListener("keydown", handleShortcut, true);
  }, [isActiveChatPanel]);

  // Mouse side-button snippets (Settings → Shortcuts) → only the active chat input.
  // A targeted dispatch names the exact slot, so it lands in that column even
  // while the MultiIDE stage is hidden behind another tab.
  useEffect(() => {
    const onInsert = (event: Event) => {
      const detail = (event as CustomEvent<InsertChatInputDetail>).detail;
      if (!detail?.text) return;
      if (detail.targetSlotId) {
        if (detail.targetSlotId !== panelId) return;
        if (detail.requestId) {
          if (handledInsertIdsRef.current.has(detail.requestId)) return;
          handledInsertIdsRef.current.add(detail.requestId);
          if (handledInsertIdsRef.current.size > 40) {
            const oldest = handledInsertIdsRef.current.values().next().value;
            if (oldest) handledInsertIdsRef.current.delete(oldest);
          }
        }
      } else if (!isActiveChatPanel()) {
        // MultiIDE: 4 panels listen — apply only to the focused/hovered one
        return;
      }
      const chunk = detail.text;
      const ackApplied = () => {
        if (!detail.requestId) return;
        window.dispatchEvent(
          new CustomEvent(INSERT_APPLIED_EVENT, {
            detail: { requestId: detail.requestId, slotId: panelId },
          })
        );
      };
      // Auto-send / notification-style delivery: go straight to the model
      // instead of parking the prompt in the composer.
      if (detail.autoSend) {
        autoSendRef.current(chunk);
        ackApplied();
        return;
      }
      setInput((current) => {
        if (!detail.append || !current.trim()) return chunk;
        const sep = current.endsWith("\n") ? "\n" : "\n\n";
        return `${current}${sep}${chunk}`;
      });
      ackApplied();
      // Focus after React paints
      window.requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        const end = el.value.length;
        el.setSelectionRange(end, end);
        setCaretPos(end);
      });
    };
    window.addEventListener(INSERT_INPUT_EVENT, onInsert as EventListener);
    return () => window.removeEventListener(INSERT_INPUT_EVENT, onInsert as EventListener);
  }, [isActiveChatPanel, panelId]);

  useEffect(() => {
    if (!showModelMenu) return;
    const handleClick = (event: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(event.target as Node)) {
        setShowModelMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showModelMenu]);

  // Auto-grow the composer smoothly with typed content and width changes, up to
  // INPUT_MAX_HEIGHT — past that point the textarea's own scrollbar takes over.
  const syncComposerHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const minH = 44;
    const prevScrollTop = el.scrollTop;
    const prevHeight = el.style.height;
    el.style.transition = "none";
    el.style.height = "auto";
    const measured = el.scrollHeight;
    const nextH = Math.max(minH, Math.min(measured, INPUT_MAX_HEIGHT));
    const nextPx = `${nextH}px`;
    if (prevHeight !== nextPx) {
      el.style.height = nextPx;
    } else {
      el.style.height = prevHeight;
    }
    el.style.overflowY = measured > INPUT_MAX_HEIGHT ? "auto" : "hidden";
    if (measured > INPUT_MAX_HEIGHT) {
      el.scrollTop = prevScrollTop;
    }
  }, []);

  useLayoutEffect(() => {
    syncComposerHeight();
  }, [input, syncComposerHeight]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastW = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastW) return;
      lastW = el.clientWidth;
      syncComposerHeight();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncComposerHeight]);

  // ── Ghost-text prompt autocomplete ───────────────────────────────────────
  // The model receives the WHOLE draft plus the caret offset, so the ghost is
  // always a continuation of what is actually written. It is hidden while the
  // feature is off, regenerated (debounced) after every edit, and inserted only
  // by Tab — plain typing simply replaces it.
  const inlineHintEnabled = inlineHint?.enabled === true;
  const inlineHintModelId = inlineHint?.modelId || "";

  useEffect(() => {
    if (hintTimerRef.current) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    // Any edit or caret move invalidates the previous suggestion immediately.
    const seq = ++hintSeqRef.current;
    setHint(null);
    if (!inlineHintEnabled) return;
    const draft = input;
    const caret = Math.max(0, Math.min(caretPos, draft.length));
    if (draft.trim().length < 3) return;
    const el = inputRef.current;
    if (el && el.selectionStart !== el.selectionEnd) return;
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      const api = window.lopster;
      if (!api?.inlineHintSuggest) return;
      void api
        .inlineHintSuggest({
          text: draft,
          caret,
          modelId: inlineHintModelId || null,
          projectName: rootPath ? rootPath.split(/[\\/]/).filter(Boolean).pop() || null : null,
        })
        .then((result) => {
          if (seq !== hintSeqRef.current) return;
          // A ghost is a single-line continuation: flatten any stray line break.
          const text = (typeof result?.text === "string" ? result.text : "")
            .replace(/\s*\n+\s*/g, " ")
            .replace(/[ \t]+$/, "");
          if (!result?.ok || !text.trim()) return;
          setHint({ text, caret, draft });
        })
        .catch(() => {
          /* suggestions are best-effort — never surface an error in the composer */
        });
    }, INLINE_HINT_DEBOUNCE_MS);
    return () => {
      if (hintTimerRef.current) {
        window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
    };
  }, [input, caretPos, inlineHintEnabled, inlineHintModelId, rootPath]);

  /** Keep the ghost layer box-identical to the textarea (font, padding, scroll). */
  const syncHintOverlay = useCallback(() => {
    const el = inputRef.current;
    const box = hintOverlayRef.current;
    if (!el || !box) return;
    const style = window.getComputedStyle(el);
    // The overlay is absolutely positioned inside the nearest positioned
    // ancestor (the composer shell), so anchor it to the textarea's real rect.
    const anchor = box.offsetParent instanceof HTMLElement ? box.offsetParent : null;
    if (anchor) {
      const anchorRect = anchor.getBoundingClientRect();
      const anchorStyle = window.getComputedStyle(anchor);
      const originLeft = anchorRect.left + (parseFloat(anchorStyle.borderLeftWidth) || 0);
      const originTop = anchorRect.top + (parseFloat(anchorStyle.borderTopWidth) || 0);
      const rect = el.getBoundingClientRect();
      box.style.left = `${rect.left - originLeft}px`;
      box.style.top = `${rect.top - originTop}px`;
    }
    box.style.width = `${el.clientWidth}px`;
    box.style.height = `${el.clientHeight}px`;
    box.style.paddingTop = style.paddingTop;
    box.style.paddingRight = style.paddingRight;
    box.style.paddingBottom = style.paddingBottom;
    box.style.paddingLeft = style.paddingLeft;
    box.style.fontFamily = style.fontFamily;
    box.style.fontSize = style.fontSize;
    box.style.fontWeight = style.fontWeight;
    box.style.fontStyle = style.fontStyle;
    box.style.letterSpacing = style.letterSpacing;
    box.style.lineHeight = style.lineHeight;
    box.style.textAlign = style.textAlign || "left";
    box.style.textIndent = style.textIndent;
    box.style.wordSpacing = style.wordSpacing;
    const tabSize = (style as unknown as { tabSize?: string }).tabSize;
    if (tabSize) box.style.tabSize = tabSize;
    box.scrollTop = el.scrollTop;
  }, []);

  // Layout effect: size/position the ghost before the browser paints it, so it
  // never appears with a stale width (that used to wrap the text early).
  useLayoutEffect(() => {
    if (hint) syncHintOverlay();
  }, [hint, input, caretPos, syncHintOverlay]);

  /** Valid only while the draft/caret it was generated for is still current. */
  const hintVisible = Boolean(
    hint && hint.draft === input && hint.caret === caretPos && inlineHintEnabled
  );

  const acceptInlineHint = () => {
    if (!hint || !hintVisible) return;
    const nextValue = `${input.slice(0, hint.caret)}${hint.text}${input.slice(hint.caret)}`;
    const nextCaret = hint.caret + hint.text.length;
    setInput(nextValue);
    setCaretPos(nextCaret);
    setHint(null);
    window.dispatchEvent(new CustomEvent("composevc-draft", { detail: { text: nextValue } }));
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const pushInputHistory = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const hist = inputHistoryRef.current;
    // Don't stack identical consecutive sends
    if (hist[hist.length - 1] === trimmed) return;
    hist.push(trimmed);
    const MAX = 100;
    if (hist.length > MAX) hist.splice(0, hist.length - MAX);
  };

  const applyHistoryEntry = (value: string) => {
    setInput(value);
    window.dispatchEvent(new CustomEvent("composevc-draft", { detail: { text: value } }));
    // Put caret at end after React paints the new value
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      const end = value.length;
      el.focus();
      el.setSelectionRange(end, end);
      setCaretPos(end);
    });
  };

  const caretOnFirstLine = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart ?? 0;
    return !el.value.slice(0, pos).includes("\n");
  };

  const caretOnLastLine = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart ?? 0;
    return !el.value.slice(pos).includes("\n");
  };

  const addPendingImages = useCallback(async (files: FileList | File[] | null | undefined) => {
    if (!files || (files as FileList).length === 0) return;
    const next = await filesToChatImages(files);
    if (!next.length) return;
    setPendingImages((prev) => {
      const merged = [...prev, ...next];
      return merged.slice(0, MAX_CHAT_IMAGES);
    });
  }, []);

  const applyPendingFiles = useCallback((next: ChatFileAttachment[]) => {
    pendingFilesRef.current = next;
    setPendingFiles(next);
  }, []);

  const flashAttachNotice = useCallback((text: string) => {
    setAttachNotice(text);
    if (attachNoticeTimer.current) window.clearTimeout(attachNoticeTimer.current);
    attachNoticeTimer.current = window.setTimeout(() => setAttachNotice(null), 6000);
  }, []);

  useEffect(
    () => () => {
      if (attachNoticeTimer.current) window.clearTimeout(attachNoticeTimer.current);
      if (dragHideTimer.current) window.clearTimeout(dragHideTimer.current);
    },
    []
  );

  /** A drop outside the window (or Esc) never fires dragleave here — clear the overlay. */
  useEffect(() => {
    const resetDrag = () => {
      if (dragHideTimer.current) {
        window.clearTimeout(dragHideTimer.current);
        dragHideTimer.current = null;
      }
      setDragActive(false);
    };
    window.addEventListener("dragend", resetDrag);
    window.addEventListener("drop", resetDrag);
    window.addEventListener("blur", resetDrag);
    return () => {
      window.removeEventListener("dragend", resetDrag);
      window.removeEventListener("drop", resetDrag);
      window.removeEventListener("blur", resetDrag);
    };
  }, []);

  /**
   * One entry point for every way files arrive (OS drop, paperclip, paste):
   * images go to the vision list, supported text files are inlined, everything
   * else is reported above the composer instead of disappearing silently.
   */
  const addPendingAttachments = useCallback(
    async (files: FileList | File[] | null | undefined) => {
      if (!files) return;
      const list = Array.from(files as File[]).filter(Boolean);
      if (!list.length) return;

      const imageFiles = list.filter((file) => isImageFile(file));
      const unsupported = list.filter((file) => !isImageFile(file) && !isSupportedChatFile(file));
      const docFiles = list.filter((file) => !isImageFile(file) && isSupportedChatFile(file));
      const problems: string[] = [];
      for (const file of unsupported.slice(0, 3)) {
        const looksLikeFolder = !file.type && !String(file.name || "").includes(".");
        problems.push(
          `${file.name || "файл"} — ${looksLikeFolder ? "папки не поддерживаются" : "формат не поддерживается"}`
        );
      }
      if (unsupported.length > 3) problems.push(`и ещё ${unsupported.length - 3} файл(ов)`);
      for (const file of imageFiles.filter((image) => image.size > MAX_CHAT_IMAGE_BYTES).slice(0, 2)) {
        problems.push(
          `${file.name || "изображение"} — больше ${formatFileSize(MAX_CHAT_IMAGE_BYTES)}`
        );
      }
      if (imageFiles.length) await addPendingImages(imageFiles);

      const next = [...pendingFilesRef.current];
      const before = next.length;
      let totalChars = next.reduce((sum, file) => sum + file.text.length, 0);

      for (const file of docFiles) {
        if (next.length >= CHAT_FILE_MAX_FILES) {
          problems.push(`не больше ${CHAT_FILE_MAX_FILES} файлов на сообщение`);
          break;
        }
        if (file.size <= 0) {
          problems.push(`${file.name || "файл"} — пустой файл или папка`);
          continue;
        }
        if (file.size > CHAT_FILE_MAX_BYTES) {
          problems.push(
            `${file.name || "файл"} — больше ${formatFileSize(CHAT_FILE_MAX_BYTES)}`
          );
          continue;
        }
        if (next.some((item) => item.name === file.name && item.size === file.size)) continue;
        const room = CHAT_FILE_MAX_TOTAL_CHARS - totalChars;
        if (room <= 0) {
          problems.push(
            `лимит текста на сообщение исчерпан (${CHAT_FILE_MAX_TOTAL_CHARS.toLocaleString("ru-RU")} символов)`
          );
          break;
        }
        try {
          let text = decodeTextBuffer(await file.arrayBuffer());
          let truncated = false;
          if (text.length > CHAT_FILE_MAX_TEXT_CHARS) {
            text = text.slice(0, CHAT_FILE_MAX_TEXT_CHARS);
            truncated = true;
          }
          if (text.length > room) {
            text = text.slice(0, room);
            truncated = true;
          }
          if (!text.trim()) {
            problems.push(`${file.name || "файл"} — нет текстового содержимого`);
            continue;
          }
          totalChars += text.length;
          next.push({
            id: `file-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            name: file.name || "file",
            size: file.size,
            mimeType: file.type || undefined,
            text,
            truncated,
          });
        } catch {
          problems.push(`${file.name || "файл"} — не удалось прочитать`);
        }
      }

      if (next.length !== before) applyPendingFiles(next);
      if (problems.length) flashAttachNotice(problems.join(" · "));
    },
    [addPendingImages, applyPendingFiles, flashAttachNotice]
  );

  /** Open/refresh the `@skill` list when the caret sits right after `@word`. */
  const updateMention = (value: string, caret: number) => {
    const match = /(^|\s)@([^\s@]*)$/u.exec(value.slice(0, caret));
    if (!match) {
      setMention(null);
      return;
    }
    const query = match[2];
    setMention((current) =>
      current && current.start === caret - query.length - 1 && current.query === query
        ? current
        : { start: caret - query.length - 1, query }
    );
  };

  useEffect(() => {
    if (!mention) {
      setMentionOptions([]);
      setMentionLoading(false);
      return;
    }
    const search = window.lopster?.skillsSearch;
    if (typeof search !== "function") return;
    const seq = ++mentionSeqRef.current;
    setMentionLoading(true);
    const timer = window.setTimeout(() => {
      search({ query: mention.query, limit: 40 })
        .then((answer) => {
          if (seq !== mentionSeqRef.current) return;
          setMentionOptions(answer && answer.ok ? answer.results : []);
          setMentionIndex(0);
        })
        .catch(() => {
          if (seq === mentionSeqRef.current) setMentionOptions([]);
        })
        .finally(() => {
          if (seq === mentionSeqRef.current) setMentionLoading(false);
        });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [mention]);

  /** Replace the typed `@query` with `@slug ` and keep typing after it. */
  const pickMention = (option: SkillMentionOption) => {
    if (!mention) return;
    const el = inputRef.current;
    const caret = el?.selectionStart ?? mention.start + 1 + mention.query.length;
    const insert = `@${option.slug} `;
    const next = input.slice(0, mention.start) + insert + input.slice(caret);
    const nextCaret = mention.start + insert.length;
    setInput(next);
    setCaretPos(nextCaret);
    setMention(null);
    setHint(null);
    window.dispatchEvent(new CustomEvent("composevc-draft", { detail: { text: next } }));
    requestAnimationFrame(() => {
      const field = inputRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(nextCaret, nextCaret);
    });
  };

  /** Full SKILL.md + file list of every installed skill mentioned as `@slug`. */
  const buildMentionedSkillsBlock = async (text: string): Promise<string> => {
    const slugs = [...new Set([...text.matchAll(/(?:^|\s)@([A-Za-z0-9][A-Za-z0-9._-]*)/g)].map((m) => m[1]))];
    const load = window.lopster?.skillsMention;
    if (!slugs.length || typeof load !== "function") return "";
    try {
      const answer = await load({ slugs });
      const found = (answer?.skills || []).filter((skill) => !skill.error && typeof skill.markdown === "string");
      return buildSkillContextBlock(found);
    } catch {
      return "";
    }
  };

  /** Shared send path — used by the composer button and by auto-send inserts. */
  const sendContent = async (raw: string, images?: ChatImageAttachment[]) => {
    const text = raw.trim();
    const filesBlock = buildAttachedFilesBlock(pendingFiles);
    if (!text && !filesBlock && !images?.length) return;
    setMention(null);
    const skillsBlock = await buildMentionedSkillsBlock(text);
    // Attachments travel inside the user turn, so queue/retry/history all keep them.
    const content = [text, skillsBlock, filesBlock].filter(Boolean).join("\n\n");
    if (text) {
      pushInputHistory(text);
    }
    historyIndexRef.current = -1;
    draftBeforeHistoryRef.current = "";
    markPinnedToBottom();
    onSend(content, images);
    setInput("");
    setCaretPos(0);
    setHint(null);
    window.dispatchEvent(new CustomEvent("composevc-draft", { detail: { text: "" } }));
    setPendingImages([]);
    applyPendingFiles([]);
    setAttachNotice(null);
    const pin = () => messagesScrollRef.current?.scrollToBottom({ smooth: false });
    pin();
    requestAnimationFrame(pin);
    window.setTimeout(pin, 32);
    window.setTimeout(pin, 120);
    window.setTimeout(pin, 280);
  };

  /** Auto-send inserts deliver the prompt straight to the model — no composer stop. */
  const autoSendContent = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    pushInputHistory(text);
    historyIndexRef.current = -1;
    draftBeforeHistoryRef.current = "";
    markPinnedToBottom();
    onSend(text, undefined);
    setHint(null);
    const pin = () => messagesScrollRef.current?.scrollToBottom({ smooth: false });
    pin();
    requestAnimationFrame(pin);
    window.setTimeout(pin, 32);
    window.setTimeout(pin, 120);
    window.setTimeout(pin, 280);
  };
  const autoSendRef = useRef<(raw: string) => void>(autoSendContent);
  autoSendRef.current = autoSendContent;

  const handleSend = () => {
    void sendContent(input, pendingImages.length ? [...pendingImages] : undefined);
  };

  // The shell gives a request back (rejected) or takes it away (sent): mirror it
  // in this panel's composer — an empty string clears the field it restored.
  useEffect(() => {
    const onFill = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; panelId?: string }>).detail;
      if (typeof detail?.text !== "string" || detail.panelId !== panelId) return;
      setInput(detail.text);
      setCaretPos(detail.text.length);
      setHint(null);
      window.dispatchEvent(new CustomEvent("composevc-draft", { detail: { text: detail.text } }));
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(detail.text!.length, detail.text!.length);
      });
    };
    window.addEventListener("composevc-fill-composer", onFill);
    return () => window.removeEventListener("composevc-fill-composer", onFill);
  }, [panelId]);

  const handlePasteImages = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items?.length) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (!files.length) return;
    e.preventDefault();
    void addPendingImages(files);
  };

  /** OS drags carry "Files"; internal slot drags do not. */
  const isOsFileDrag = (transfer?: DataTransfer | null): boolean =>
    Boolean(transfer && Array.from(transfer.types || []).includes("Files"));

  /** Hide the overlay a beat after the pointer leaves — moving between child
   *  elements fires leave/enter pairs that would otherwise flicker. */
  const scheduleDragHide = () => {
    if (dragHideTimer.current) window.clearTimeout(dragHideTimer.current);
    dragHideTimer.current = window.setTimeout(() => {
      dragHideTimer.current = null;
      setDragActive(false);
    }, 140);
  };

  const cancelDragHide = () => {
    if (dragHideTimer.current) {
      window.clearTimeout(dragHideTimer.current);
      dragHideTimer.current = null;
    }
  };

  const handlePanelDragEnter = (e: React.DragEvent) => {
    if (!isOsFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    cancelDragHide();
    if (!dragActive) setDragActive(true);
  };

  const handlePanelDragOver = (e: React.DragEvent) => {
    if (!isOsFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    cancelDragHide();
    if (!dragActive) setDragActive(true);
  };

  const handlePanelDragLeave = () => {
    if (!dragActive) return;
    scheduleDragHide();
  };

  /**
   * Drop anywhere on THIS chat column → attach to this chat. The pending state
   * lives inside ChatPanel, so a split view never mixes attachments between chats.
   */
  const handlePanelDrop = (e: React.DragEvent) => {
    if (!isOsFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    cancelDragHide();
    setDragActive(false);
    const dropped = e.dataTransfer?.files;
    if (dropped?.length) void addPendingAttachments(dropped);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // `@skill` list owns the arrows, Enter/Tab and Escape while it is open.
    if (mention && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.key === "Escape") {
        e.preventDefault();
        setMention(null);
        return;
      }
      if (mentionOptions.length > 0) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const step = e.key === "ArrowDown" ? 1 : -1;
          setMentionIndex((index) => (index + step + mentionOptions.length) % mentionOptions.length);
          return;
        }
        if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
          e.preventDefault();
          pickMention(mentionOptions[Math.min(mentionIndex, mentionOptions.length - 1)]);
          return;
        }
      }
    }
    // Ghost suggestion: Tab inserts it, Escape dismisses it. Everything else
    // (typing, arrows, Enter) leaves the hint to be regenerated normally.
    if (hintVisible) {
      if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        acceptInlineHint();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setHint(null);
        return;
      }
    }
    // Shell-like input history: ↑ older / ↓ newer (only when not mid multi-line edit)
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const el = inputRef.current;
      const hist = inputHistoryRef.current;
      if (el && hist.length > 0) {
        if (e.key === "ArrowUp" && caretOnFirstLine(el)) {
          e.preventDefault();
          if (historyIndexRef.current === -1) {
            draftBeforeHistoryRef.current = input;
            historyIndexRef.current = hist.length - 1;
          } else if (historyIndexRef.current > 0) {
            historyIndexRef.current -= 1;
          }
          applyHistoryEntry(hist[historyIndexRef.current] || "");
          return;
        }
        if (e.key === "ArrowDown" && caretOnLastLine(el)) {
          if (historyIndexRef.current === -1) {
            // Already on live draft — let caret move normally if multi-line
          } else {
            e.preventDefault();
            if (historyIndexRef.current < hist.length - 1) {
              historyIndexRef.current += 1;
              applyHistoryEntry(hist[historyIndexRef.current] || "");
            } else {
              // Past newest → restore the draft that was there before browsing
              historyIndexRef.current = -1;
              applyHistoryEntry(draftBeforeHistoryRef.current);
            }
            return;
          }
        }
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  /* A chat that just received its session id keeps the note written while unnamed. */
  useEffect(() => {
    const prev = noteKeyRef.current;
    if (prev.key === noteTarget.key) return;
    const store = readChatNotes();
    if (prev.draft && !noteTarget.draft && store[prev.key] && !store[noteTarget.key]) {
      store[noteTarget.key] = store[prev.key];
      delete store[prev.key];
      writeChatNotes(store);
    }
    noteKeyRef.current = noteTarget;
    setChatNote(store[noteTarget.key] || null);
    setNoteEditing(false);
  }, [noteTarget]);

  /* Never paint the previous chat's note for one frame after a switch. */
  const noteSynced = noteKeyRef.current.key === noteTarget.key;
  const shownNote = noteSynced ? chatNote : null;
  const noteEditingActive = noteSynced && noteEditing;
  /* One shared tint recipe, so the rail line and the header line match exactly. */
  const noteTint = shownNote ? chatNoteTint(shownNote.hue) : undefined;

  /** Empty text clears the note; the hue sticks to the chat once picked. */
  const commitChatNote = (raw: string) => {
    const text = raw.trim().slice(0, CHAT_LABEL_MAX);
    const store = readChatNotes();
    if (!text) {
      delete store[noteTarget.key];
      writeChatNotes(store);
      setChatNote(null);
    } else {
      const next: ChatNote = { text, hue: shownNote?.hue ?? pickChatNoteHue() };
      store[noteTarget.key] = next;
      writeChatNotes(store);
      setChatNote(next);
    }
    setNoteEditing(false);
  };

  /** Chat action buttons — rendered in the header bar (multi-slot) and inside the composer foot (single stage). */
  const headerActionButtons = (
    <>
          <button
            onClick={onNewChat}
            title={labels.newChat}
            className="chat-header-icon"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setShowHistory(false);
              setChatBookmarksModalOpen(true);
            }}
            title="Saved chat IDs"
            aria-label="Saved chat IDs"
            className={`chat-header-icon ${chatBookmarksModalOpen ? "is-active" : ""}`}
          >
            <Bookmark className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onCopySession}
            title="Copy session"
            aria-label="Copy session"
            className="chat-header-icon"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onPasteSession}
            title="Paste copied session as a new chat"
            aria-label="Paste copied session"
            className="chat-header-icon"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
          </button>
          {onToggleOneShot && (
            <button
              onClick={onToggleOneShot}
              title={oneShotEnabled ? labels.oneShotOn : labels.oneShotOff}
              aria-pressed={oneShotEnabled}
              className={`chat-header-icon ${oneShotEnabled ? "is-oneshot" : ""}`}
            >
              <Zap className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => {
              setShowHistory((value) => {
                const next = !value;
                if (next) onRefreshSessions?.();
                return next;
              });
            }}
            title={labels.chatHistory}
            className={`chat-header-icon ${showHistory ? "is-active" : ""}`}
          >
            <History className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onToggleAutoInsert}
            title={autoInsertEnabled ? "Auto-insert: on" : "Auto-insert: off"}
            className={`chat-header-icon ${autoInsertEnabled ? "is-autoinsert" : ""}`}
          >
            <ListPlus className="w-3.5 h-3.5" />
          </button>
    </>
  );

  return (
    <div
      ref={panelRootRef}
      className={`relative flex flex-col min-w-0 overflow-hidden chat-col-glass chat-tl${thinking ? " is-thinking" : ""} ${
        fill
          ? "h-full w-full flex-1 border-0"
          : `flex-shrink-0 border-l border-ink-200 ${isResizing ? "" : "animate-fade-in"}`
      }`}
      onDragEnter={handlePanelDragEnter}
      onDragOver={handlePanelDragOver}
      onDragLeave={handlePanelDragLeave}
      onDrop={handlePanelDrop}
      style={
        fill
          ? { width: "100%", minWidth: 0, maxWidth: "none", height: "100%" }
          : { width: chatWidth, minWidth: CHAT_WIDTH_MIN, maxWidth: CHAT_WIDTH_MAX }
      }
    >
      {!fill && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat"
          title="Drag to resize chat"
          onPointerDown={startChatResize}
          className={`chat-resize-handle ${isResizing ? "is-dragging" : ""}`}
        />
      )}

      {/* Header */}
      {studioVariant ? (
        <div className="chat-header-bar">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={onNewChat}
              title={labels.newChat}
              className="studio-chat-hdr-btn"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Новый чат</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowHistory((value) => {
                  const next = !value;
                  if (next) onRefreshSessions?.();
                  return next;
                });
              }}
              title={labels.chatHistory}
              className={`studio-chat-hdr-btn ${showHistory ? "is-active" : ""}`}
            >
              <History className="w-3.5 h-3.5" />
              <span>История</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                thinking ? "bg-white animate-pulse" : "bg-zinc-600"
              }`}
            />
            <span>{thinking ? "в работе" : "готов"}</span>
          </div>
        </div>
      ) : (
      <div className="chat-header-bar">
        <div className="flex items-center gap-0.5 min-w-0 flex-shrink-0">
          {headerActionButtons}
        </div>
          <div className="chat-status-rings" aria-hidden>
            <span
              className={`chat-status-ring${hasProjectInstructions || panelIsolation ? " is-on" : ""}`}
              title={
                panelIsolation
                  ? "Project instructions are isolated to this panel"
                  : hasProjectInstructions
                    ? "Project instructions are set"
                    : "No project instructions"
              }
            />
            <span
              className={`chat-status-ring${thinking ? " is-on is-live" : ""}`}
              title={thinking ? "Working" : "Idle"}
            />
            <span
              className={`chat-status-ring${messageQueue.length > 0 ? " is-on" : ""}`}
              title={messageQueue.length ? `${messageQueue.length} queued` : "Queue empty"}
            />
          </div>
	      </div>
      )}
      <div className="chat-tl-progress" aria-hidden />
      {/* Note under the header — one quiet tinted line: what this chat is about. */}
      {!studioVariant && (
      <div className={`chat-note-row${shownNote || noteEditingActive ? "" : " is-empty"}`}>
        {noteEditingActive ? (
          <input
            autoFocus
            className="chat-note-input"
            style={noteTint ? { color: noteTint } : undefined}
            value={noteDraft}
            maxLength={CHAT_LABEL_MAX}
            placeholder="Что здесь делаю…"
            aria-label="Подпись чата"
            onChange={(event) => setNoteDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitChatNote(noteDraft);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setNoteEditing(false);
              }
            }}
            onBlur={() => commitChatNote(noteDraft)}
          />
        ) : (
          <button
            type="button"
            className={`chat-note${shownNote ? " is-tinted" : ""}`}
            style={noteTint ? { color: noteTint } : undefined}
            title={shownNote ? "Подпись чата — нажмите, чтобы изменить" : "Подписать чат"}
            onClick={() => {
              setNoteDraft(shownNote?.text || "");
              setNoteEditing(true);
            }}
          >
            {shownNote ? (
              <>
                <span className="chat-note-dot" aria-hidden />
                <span className="chat-note-text">{shownNote.text}</span>
              </>
            ) : (
              <>
                <PenLine className="chat-note-pen w-3 h-3" />
                <span className="chat-note-text">подписать чат — что здесь делаю</span>
              </>
            )}
          </button>
        )}
        {shownNote && !noteEditingActive && (
          <button
            type="button"
            className="chat-note-clear"
            title="Убрать подпись"
            aria-label="Убрать подпись"
            onClick={() => commitChatNote("")}
          >
            <X className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
      )}
      {showHistory && (
        <ChatHistoryMenu
          sessions={sessions}
          rootPath={sessionRoot ?? rootPath}
          activeSessionId={activeSessionId}
          runningSessionIds={runningSessionIds}
          onSelect={onSelectSession}
          onDelete={onDeleteSession}
          onClose={() => setShowHistory(false)}
          title={labels.chatHistory}
          emptyLabel={labels.noChatsYet}
          searchPlaceholder={labels.searchChats || "Search chats…"}
          noResultsLabel={labels.noResults || "No chats found"}
        />
      )}

      {chatBookmarksModalOpen && (
        <ChatBookmarksModal activeSessionId={activeSessionId} rootPath={sessionRoot ?? rootPath} onRefreshSessions={onRefreshSessions} onSelectSession={onSelectSession} onClose={() => setChatBookmarksModalOpen(false)} />
      )}

      {autoInsertModalOpen &&
        createPortal(
          <AutoInsertModal
          enabled={autoInsertEnabled}
          messages={autoInsertMessages}
          messageEnabled={autoInsertMessageEnabled}
          onToggle={onToggleAutoInsert}
          onToggleMessage={(index) => onToggleAutoInsertMessage?.(index)}
          onAdd={onAddAutoInsertMessage}
          onRemove={onRemoveAutoInsertMessage}
          onClose={() => setAutoInsertModalOpen(false)}
          labels={{
            autoInsert: labels.autoInsert,
            autoInsertHint: labels.autoInsertHint,
            autoInsertOn: labels.autoInsertOn,
            autoInsertOff: labels.autoInsertOff,
            autoInsertEmpty: labels.autoInsertEmpty,
            autoInsertPlaceholder: labels.autoInsertPlaceholder,
            autoInsertAdd: labels.autoInsertAdd,
            autoInsertSearch: labels.autoInsertSearch,
            copy: labels.queueCopy,
            noResults: labels.noResults,
          }}
          />,
          document.body
        )}

      {instructionsModalOpen && (
        <InstructionsModal
          rootPath={rootPath}
          panelId={panelId}
          panelLabel={`T${(slotIndex ?? 0) + 1}`}
          onClose={() => setInstructionsModalOpen(false)}
          labels={{
            instructions: labels.instructions,
            instructionsHint: labels.instructionsHint,
            instructionsGlobal: labels.instructionsGlobal,
            instructionsProject: labels.instructionsProject,
            instructionsGlobalHint: labels.instructionsGlobalHint,
            instructionsProjectHint: labels.instructionsProjectHint,
            instructionsProjectNoFolder: labels.instructionsProjectNoFolder,
            instructionsPlaceholder: labels.instructionsPlaceholder,
            instructionsSave: labels.instructionsSave,
            instructionsSaved: labels.instructionsSaved,
            instructionsPanel: labels.instructionsPanel,
            instructionsPanelIsolation: labels.instructionsPanelIsolation,
            instructionsPanelIsolationHint: labels.instructionsPanelIsolationHint,
            instructionsPanelIsolationOn: labels.instructionsPanelIsolationOn,
            instructionsPanelIsolated: labels.instructionsPanelIsolated,
          }}
        />
      )}

      {agentTodos.length > 0 && (
        <div className="px-4 pt-2 pb-0">
          <TodoPanel
            todos={agentTodos}
            labels={{
              agentTodo: labels.agentTodo,
              agentTodoHint: labels.agentTodoHint,
              agentTodoEmpty: labels.agentTodoEmpty,
            }}
          />
        </div>
      )}

      <div className="chat-panel-row">
      <div className="chat-panel-col">
      {/* Messages */}
      <ChatMonoScroll
        ref={messagesScrollRef}
        className="flex-1 min-h-0"
        showScrollToBottom
        scrollToBottomLabel={labels.scrollToBottom}
      >
      <div className="relative chat-tl-feed min-h-full">
        {messages.map((msg, msgIndex) => {
          // Context filler: in the prompt, never on screen.
          if (msg.hidden === true) return null;
          const compactMatch = msg.role === "assistant" ? msg.content.match(COMPACT_SUMMARY_RE) : null;
          if (compactMatch) {
            return (
              <div key={msg.id} className="animate-fade-in">
                <CompactedSummaryCard count={compactMatch[1]} summary={compactMatch[2]} />
              </div>
            );
          }

          const isToolsOnly =
            msg.role === "assistant" &&
            (!msg.content || !msg.content.trim()) &&
            !(msg.images && msg.images.length) &&
            Boolean(msg.toolSteps && msg.toolSteps.length > 0);
          const summarySteps =
            msg.toolSteps && msg.toolSteps.length > 0
              ? msg.toolSteps
              : messages[msgIndex - 1]?.role === "assistant" &&
                  messages[msgIndex - 1]?.toolSteps &&
                  messages[msgIndex - 1]!.toolSteps!.length > 0
                ? messages[msgIndex - 1]!.toolSteps
                : undefined;
          const isUser = msg.role === "user";
          // Files the user attached live inside the turn as <attached-file> blocks.
          // The bubble shows chips + the typed text; the raw blocks stay in the
          // transcript so retry / later turns still give the model the content.
          const parsedAttachments = isUser ? splitAttachedFiles(msg.content || "") : null;
          const attachedFiles = parsedAttachments?.files || [];
          const attachedSkills = parsedAttachments?.skills || [];
          const displayContent = parsedAttachments ? parsedAttachments.displayText : msg.content;
          const hasBody =
            Boolean(displayContent?.trim()) ||
            attachedFiles.length > 0 ||
            attachedSkills.length > 0 ||
            (isUser && Boolean(msg.images?.length));
          // Short answers keep their stats on the same row as the copy button.
          const inlineStats =
            msg.role === "assistant" &&
            Boolean(msg.runStats) &&
            hasBody &&
            !(displayContent?.trim() && summarySteps && hasChangedFiles(summarySteps));

          return (
            <div
              key={msg.id}
              className={`animate-fade-in tl-ev ${isUser ? "is-user" : "is-ai"}${isToolsOnly ? " is-tools" : ""}${
                msg.runStats ? " is-done" : ""
              }`}
            >
              <span className="tl-dot" aria-hidden />
              <div className="tl-body">
              <div className="tl-lab">
                {isToolsOnly ? "Tools" : msg.role === "assistant" ? "ComposeVC" : "You"}
                <span className="tl-time">{timelineStamp(msg.timestamp, messages[msgIndex - 1]?.timestamp)}</span>
              </div>
              {msg.toolSteps && msg.toolSteps.length > 0 && (
                <HistoricalToolSteps
                  steps={msg.toolSteps}
                  usedLabel={labels.usedTools}
                  toolLabel={labels.tool}
                  toolsPluralLabel={labels.toolsPlural}
                  more={labels.more}
                  moreCount={labels.moreCount}
                  collapse={labels.collapse}
                  collapseUnits={labels.collapseUnits}
                  allUnitsCount={labels.allUnitsCount}
                  hideVisionPreviewCard={Boolean(msg.images?.length)}
                />
              )}
              <div className={isUser && hasBody ? "chat-msg-user" : undefined}>
                {msg.images && msg.images.length > 0 && (
                  <div className="mb-2">
                    <ChatImageThumbs
                      images={msg.images}
                      size="md"
                      onOpen={(index) => setLightbox({ images: msg.images || [], index })}
                    />
                  </div>
                )}
                {attachedSkills.length > 0 && (
                  <div className="mb-2 chat-skill-chips">
                    {attachedSkills.map((skill) => (
                      <span key={skill.slug} className="chat-skill-chip" title={skill.name}>
                        <BookOpen />@{skill.slug}
                      </span>
                    ))}
                  </div>
                )}
                {attachedFiles.length > 0 && (
                  <div className="mb-2">
                    <ChatFileChips files={attachedFiles} variant="message" />
                  </div>
                )}
                {hasBody ? (
                  <>
                    {displayContent?.trim() ? (
                      <>
                        <MarkdownContent content={displayContent} />
                        {/* With a turn summary the changed files move into the shared footer. */}
                        {!msg.runStats && summarySteps && summarySteps.length > 0 && (
                          <ChangedFilesSummary steps={summarySteps} rootPath={rootPath} />
                        )}
                      </>
                    ) : null}
                    <MessageActions
                      content={msg.content}
                      copyContent={displayContent || ""}
                      role={msg.role}
                      images={msg.images}
                      retryLabel={labels.retry}
                      retryDisabled={thinking}
                      showCopy={Boolean(displayContent?.trim())}
                      extra={inlineStats && msg.runStats ? <TurnStatsBar stats={msg.runStats} compact /> : null}
                      onRetry={(text, imgs) => {
                        markPinnedToBottom();
                        onSend(text, imgs, { skipAutoInsert: true });
                        const pin = () => messagesScrollRef.current?.scrollToBottom({ smooth: false });
                        pin();
                        requestAnimationFrame(pin);
                      }}
                    />
                  </>
                ) : null}
              </div>
              {msg.role === "assistant" && msg.runStats ? (
                displayContent?.trim() && summarySteps && hasChangedFiles(summarySteps) ? (
                  <div className="turn-footer animate-fade-in">
                    <ChangedFilesSummary steps={summarySteps} rootPath={rootPath} />
                    <TurnStatsBar stats={msg.runStats} />
                  </div>
                ) : inlineStats ? null : (
                  <TurnStatsBar stats={msg.runStats} compact />
                )
              ) : null}
              </div>
            </div>
          );
        })}
        {thinking && (
          <div className="animate-fade-in tl-ev is-ai is-run">
            <span className="tl-dot" aria-hidden />
            <div className="tl-body space-y-2">
            {/* The live status (dots, tok/s, elapsed, tool count) is one block
                at the bottom of this event — the cards below are never folded away. */}
            {/* Vision results appear here the moment the tool returns — not only
                after the turn is saved into history. */}
            {liveVisionImages.length > 0 && (
              <div className="mb-2 animate-fade-in">
                <ChatImageThumbs
                  images={liveVisionImages}
                  size="md"
                  onOpen={(index) => setLightbox({ images: liveVisionImages, index })}
                />
              </div>
            )}
            {/* Only the newest chunk — the answer being written — is ever shown.
                The commentary between tool calls is dropped rather than
                repeated; every tool card stays visible. */}
            {/* Tools whose timeline slot was trimmed in a long turn (the timeline keeps
                the newest items) are older than everything in it — show them first,
                so finished calls never drop below the one that is still running. */}
            {liveTimeline.length > 0 &&
              (() => {
                const shown = new Set(
                  liveTimeline.filter((i) => i.kind === "tool").map((i) => (i as { toolCallId: string }).toolCallId)
                );
                const orphan = toolActivity.filter((s) => s.toolCallId && !shown.has(s.toolCallId));
                return orphan.length > 0 ? (
                  <ToolActivityList
                    steps={orphan}
                    more={labels.more}
                    moreCount={labels.moreCount}
                    collapse={labels.collapse}
                    collapseUnits={labels.collapseUnits}
                    allUnitsCount={labels.allUnitsCount}
                  />
                ) : null;
              })()}
            {liveTimeline.length > 0 ? (
              <>
                {liveTimeline.map((item) => {
                  if (item.kind === "text") {
                    if (item.id !== lastLiveTextId) return null;
                    return <MarkdownContent key={item.id} content={item.text} />;
                  }
                  const step = toolActivity.find((s) => s.toolCallId === item.toolCallId);
                  if (!step) return null;
                  return (
                    <ToolActivityList
                      key={item.id}
                      steps={[step]}
                      more={labels.more}
                      moreCount={labels.moreCount}
                      collapse={labels.collapse}
                      collapseUnits={labels.collapseUnits}
                      allUnitsCount={labels.allUnitsCount}
                    />
                  );
                })}
                {!hasLiveTimelineText && latestAssistantDraft.trim() && (
                  <MarkdownContent content={latestAssistantDraft} />
                )}
              </>
            ) : (
              <>
                {toolActivity.length > 0 && (
                  <ToolActivityList
                    steps={toolActivity}
                    more={labels.more}
                    moreCount={labels.moreCount}
                    collapse={labels.collapse}
                    collapseUnits={labels.collapseUnits}
                    allUnitsCount={labels.allUnitsCount}
                  />
                )}
                {assistantDrafts.slice(-1).map((text, index) => (
                  <MarkdownContent key={`${index}-${text.slice(0, 24)}`} content={text} />
                ))}
              </>
            )}
            {studioVariant ? (
              <StudioThinkingIndicator label={statusLabel || undefined} toolCount={toolActivity.length} />
            ) : (
              <ThinkingIndicator label={statusLabel || undefined} meta toolCount={toolActivity.length} />
            )}
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>
      </ChatMonoScroll>
      </div>
      </div>

      {/* Input */}
      <div className="chat-input-dock relative min-w-0 z-[1]">        {!compactionBanner && compactNotice && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 w-[calc(100%-32px)] -translate-x-1/2 animate-fade-in">
            <div className="flex items-center gap-2 rounded-lg border border-ink-200 bg-ink-100/95 px-3 py-2 shadow-2xl backdrop-blur-sm">
              <Sparkles
                className={`w-3.5 h-3.5 flex-shrink-0 ${compactNotice.tone === "error" ? "text-status-err" : "text-ink-500"}`}
              />
              <div className="min-w-0 text-[11px] text-ink-800">{compactNotice.text}</div>
            </div>
          </div>
        )}
        {hasComposerContext && (
          <div className="chat-composer-context">
            {/* Background skill scout: what the lever found for this turn. */}
            <SkillScoutBar scout={skillScout} onDismiss={onDismissSkillScout} />
            {/* Global memory dig: countdown while it digs, then what it handed the agent. */}
            <MemoryDigBar dig={memoryDig} onDismiss={onDismissMemoryDig} />
            {/* Plain sub-agents surface as one compact line here, not as live rows in the chat. */}
            <SubagentBar
              running={subagentLive.running}
              done={subagentLive.done}
              total={subagentLive.total}
            />
        {messageQueue.length > 0 && (
          <div className="chat-queue mb-2">
            <div className="chat-queue-head">
              <span className="tool-prompt" aria-hidden>
                $
              </span>
              <span className="chat-queue-title">
                {labels.queue}
                <span className="chat-queue-count">{messageQueue.length}</span>
              </span>
              <span className="chat-queue-hint">{labels.queueWaiting}</span>
              {onClearMessageQueue && (
                <button type="button" onClick={onClearMessageQueue} className="chat-queue-clear">
                  {labels.queueClear}
                </button>
              )}
            </div>
            <div className="chat-queue-list">
              {messageQueue.map((item, index) => {
                const isEditing = editingQueueId === item.id;
                const queued = splitAttachedFiles(item.content || "");
                return (
                  <div
                    key={item.id}
                    className={`chat-queue-item${isEditing ? " is-editing" : ""}${item.injecting ? " is-injecting" : ""}`}
                  >
                    <span className="chat-queue-index">{String(index + 1).padStart(2, "0")}</span>
                    {isEditing ? (
                      <>
                        <textarea
                          className="chat-queue-edit-input"
                          value={editingQueueText}
                          onChange={(event) => setEditingQueueText(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey) {
                              event.preventDefault();
                              const value = editingQueueText.trim();
                              const full = [value, editingQueueBlocks].filter(Boolean).join("\n\n");
                              if (full) onEditQueuedMessage?.(item.id, full);
                              setEditingQueueId(null);
                              setEditingQueueText("");
                              setEditingQueueBlocks("");
                            } else if (event.key === "Escape") {
                              setEditingQueueId(null);
                              setEditingQueueText("");
                              setEditingQueueBlocks("");
                            }
                          }}
                          rows={2}
                          autoFocus
                          aria-label="Edit queue message"
                        />
                        <button
                          type="button"
                          className="chat-queue-remove chat-queue-edit-save"
                          onClick={() => {
                            const value = editingQueueText.trim();
                            const full = [value, editingQueueBlocks].filter(Boolean).join("\n\n");
                            if (full) onEditQueuedMessage?.(item.id, full);
                            setEditingQueueId(null);
                            setEditingQueueText("");
                            setEditingQueueBlocks("");
                          }}
                          title={labels.queueSave}
                          aria-label="Save"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          className="chat-queue-remove"
                          onClick={() => {
                            setEditingQueueId(null);
                            setEditingQueueText("");
                          }}
                          title={labels.queueCancel}
                          aria-label="Cancel"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </>
                    ) : (
                      <>
                        <span
                          className="chat-queue-text"
                          title={
                            queued.displayText ||
                            (queued.files.length
                              ? queued.files.map((file) => file.name).join(", ")
                              : item.images?.length
                                ? `${item.images.length} image(s)`
                                : "")
                          }
                        >
                          {queued.displayText ||
                            (queued.files.length
                              ? `📎 ${queued.files.map((file) => file.name).join(", ")}`
                              : item.images?.length
                                ? `🖼 ${item.images.length} image(s)`
                                : "")}
                        </span>
                        {item.injecting ? (
                          <span className="chat-queue-injecting" title="Передано агенту — он возьмёт это на следующем шаге, не прерывая текущую задачу">
                            в ход…
                          </span>
                        ) : (
                          onInjectQueuedMessage && (
                            <button
                              type="button"
                              className="chat-queue-inject"
                              onClick={() => onInjectQueuedMessage(item.id)}
                              title="Отправить в текущий ход: агент увидит это сразу, сделает вместе с текущей задачей, не прерывая её"
                              aria-label="Отправить в текущий ход"
                            >
                              <CornerDownRight className="w-3 h-3" />
                              <span>в ход</span>
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          className="chat-queue-remove"
                          onClick={() => void handleCopyQueued(item.id, item.content || "")}
                          title={labels.queueCopy}
                          aria-label="Copy queue message"
                        >
                          {copiedQueueId === item.id ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                        {onEditQueuedMessage && (
                          <button
                            type="button"
                            className="chat-queue-remove chat-queue-edit"
                            onClick={() => {
                              setEditingQueueId(item.id);
                              setEditingQueueText(queued.displayText);
                              setEditingQueueBlocks(queued.attachmentsBlock);
                            }}
                            title={labels.queueEdit}
                            aria-label="Edit queue message"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                        {onRemoveQueuedMessage && (
                          <button
                            type="button"
                            onClick={() => onRemoveQueuedMessage(item.id)}
                            className="chat-queue-remove"
                            title={labels.queueClear}
                            aria-label="Remove from queue"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {compactionBanner && (
          <CompactionBanner
            info={compactionBanner}
            label={labels.compactedBanner}
            msgsSavedTokens={labels.msgsSavedTokens}
          />
        )}
        {attachNotice && (
          <div className="chat-attach-note" role="status">
            {attachNotice}
          </div>
        )}
          </div>
        )}
        {/* Memory lever on + confirmation asked: the request waits here until
            the user sends it, drops memory for this one, or rejects it. */}
        {pendingSendMemory && (
          <div className="chat-send-confirm" role="group" aria-label="Подтверждение отправки с памятью">
            <span className="chat-send-confirm-icon" aria-hidden>
              <BrainCircuit className="w-3.5 h-3.5" />
            </span>
            <span className="chat-send-confirm-text">
              <b>Память вкл · {pendingSendMemory.minutes} мин</b>
              <span>уходи, когда решишь — Отправить, или Отклонить</span>
            </span>
            <span className="flex-1" />
            {onSendPendingWithoutMemory && (
              <button
                type="button"
                className="chat-send-confirm-btn is-quiet"
                onClick={onSendPendingWithoutMemory}
                title="Выключить «Память» для этого чата и отправить запрос без раскопа"
              >
                без памяти
              </button>
            )}
            <button
              type="button"
              className="chat-send-confirm-btn is-reject"
              onClick={onDiscardPendingSend}
              title="Не отправлять — текст вернётся в поле ввода"
            >
              <X className="w-3 h-3" />
              отклонить
            </button>
            <button
              type="button"
              className="chat-send-confirm-btn is-send"
              onClick={onSendPendingWithMemory}
              title="Отправить запрос с раскопом памяти"
            >
              <Send className="w-3 h-3" />
              отправить
            </button>
          </div>
        )}
        {/* Background shells / work timer sit above the composer as quiet lines. */}
        <BackgroundTasks sessionId={activeSessionId} />
        <WorkTimer sessionId={activeSessionId} />
        <div className="chat-composer-shell">
          {composerTopSlot}
          {(pendingFiles.length > 0 || pendingImages.length > 0) && (
            <div className="chat-attach-tray">
              <ChatFileChips
                files={pendingFiles}
                onRemove={(id) =>
                  applyPendingFiles(pendingFilesRef.current.filter((file) => file.id !== id))
                }
              />
              {pendingImages.length > 0 && (
                <ChatImageThumbs
                  images={pendingImages}
                  size="sm"
                  onOpen={(index) => setLightbox({ images: pendingImages, index })}
                  onRemove={(id) => setPendingImages((prev) => prev.filter((img) => img.id !== id))}
                />
              )}
            </div>
          )}
          {/* The field and its ghost continuation share one positioned box, so the
              ghost stays glued to the caret no matter what sits above it. */}
          <div className="relative min-w-0 chat-composer-field">
            {mention ? (
              <SkillMentionMenu
                query={mention.query}
                options={mentionOptions}
                activeIndex={mentionIndex}
                loading={mentionLoading}
                onHover={setMentionIndex}
                onPick={pickMention}
                labels={{
                  title: labels.skillMentionTitle || "Skills",
                  empty: labels.skillMentionEmpty || "No matching skills",
                  hint: labels.skillMentionHint || "↑↓ · Enter · Esc",
                }}
              />
            ) : null}
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => {
                const value = e.target.value;
                const caret = e.target.selectionStart ?? value.length;
                setInput(value);
                setCaretPos(caret);
                setHint(null);
                updateMention(value, caret);
                window.dispatchEvent(new CustomEvent("composevc-draft", { detail: { text: value } }));
              }}
              onSelect={(e) => {
                const el = e.currentTarget;
                const caret = el.selectionStart ?? 0;
                setCaretPos(caret);
                // A real selection has no single insertion point — drop the ghost.
                if (el.selectionStart !== el.selectionEnd) {
                  setHint(null);
                  setMention(null);
                } else {
                  updateMention(el.value, caret);
                }
              }}
              onScroll={syncHintOverlay}
              onBlur={() => {
                setHint(null);
                setMention(null);
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePasteImages}
              placeholder={labels.askAnything}
              rows={1}
              style={{
                minHeight: "44px",
                maxHeight: `${INPUT_MAX_HEIGHT}px`,
              }}
              className="w-full bg-transparent px-3.5 pt-3 pb-2 text-[13px] leading-[20px] text-ink-950 placeholder-ink-600 resize-none outline-none scrollbar-chat"
            />
            {hint && hintVisible ? (
              /* Ghost continuation is absolutely positioned over the textarea, so
                 it never shifts the layout. Same font metrics + padding keep it
                 aligned with the caret. */
              <div
                ref={hintOverlayRef}
                aria-hidden="true"
                className="pointer-events-none absolute overflow-hidden whitespace-pre-wrap break-words text-[13px] leading-[20px] text-transparent"
                style={{ top: 0, left: 0, padding: "12px 14px 8px" }}
              >
                <span style={{ visibility: "hidden" }}>{input.slice(0, hint.caret)}</span>
                <span style={{ color: "var(--ink-500)", opacity: 0.62 }}>{hint.text}</span>
                <span style={{ visibility: "hidden" }}>{input.slice(hint.caret)}</span>
              </div>
            ) : null}
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              void addPendingAttachments(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={docInputRef}
            type="file"
            accept={CHAT_FILE_ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              void addPendingAttachments(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="chat-composer-toolbar">
            {/* Model picker / reasoning effort live on the left of the unified
                bottom toolbar — one baseline, one height, zero staircase wrapping. */}
            <div className="chat-chip-row relative" ref={toolsMenuRef}>
              <ModelPicker
                open={showModelMenu}
                onOpenChange={(next) => {
                  setShowModelMenu(next);
                }}
                providers={providers}
                models={models}
                selectedModelId={selectedModelId}
                onSelectModel={onSelectModel}
                labels={{
                  selectModel: labels.selectModel,
                  noModelsConfigured: labels.noModelsConfigured,
                  searchModels: labels.searchModels,
                  noModelsFound: labels.noModelsFound,
                }}
              />

              {showEffortSlider && onSelectReasoningEffort ? (
                <ReasoningEffortSlider
                  value={reasoningEffort}
                  onChange={onSelectReasoningEffort}
                  disabled={thinking}
                />
              ) : null}
            </div>

            <div className="chat-composer-actions min-w-0">
              <button
                type="button"
                onClick={() => docInputRef.current?.click()}
                title="Прикрепить файлы (или перетащите их в этот чат)"
                className="chat-composer-icon-btn"
                aria-label="Attach files"
              >
                <Paperclip className="w-3.5 h-3.5" />
              </button>
              {!studioVariant && (
                <>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach images (or paste / drop)"
                    className="chat-composer-icon-btn"
                    aria-label="Attach images"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                  </button>
                  <McpConnector rootPath={rootPath} />
                  <button
                    type="button"
                    onClick={() => setAutoInsertModalOpen(true)}
                    title={labels.autoInsert}
                    aria-label={labels.autoInsert}
                    className="chat-composer-icon-btn"
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              {!studioVariant && (
                <button
                  type="button"
                  onClick={() => setInstructionsModalOpen(true)}
                  title={labels.instructions}
                  aria-label={labels.instructions}
                  className="chat-composer-icon-btn"
                >
                  <FileText className="w-3.5 h-3.5" />
                </button>
              )}
              {onToggleMemoryLever && (
                <>
                  <span className="chat-composer-sep" aria-hidden="true" />
                  <ComposerLevers
                    memoryEnabled={memoryLeverEnabled}
                    onToggleMemory={onToggleMemoryLever}
                    memoryMinutes={memoryDigMinutes}
                    onChangeMemoryMinutes={onChangeMemoryDigMinutes}
                    confirmOnMemory={confirmOnMemory}
                    onToggleConfirmOnMemory={onToggleConfirmOnMemory}
                    skillsEnabled={skillScoutEnabled}
                    onToggleSkills={onToggleSkillScout}
                    compactEnabled={compactLeverEnabled}
                    onToggleCompact={onToggleCompactLever}
                    compactTokens={compactTokens}
                    onChangeCompactTokens={onChangeCompactTokens}
                  />
                </>
              )}
              <span className="chat-composer-sep" aria-hidden="true" />
              <ContextRing
                usedTokens={usedTokens}
                limitTokens={contextLimit}
                compacting={compacting}
                onCompact={onCompact}
                labels={{
                  contextUsage: labels.contextUsage,
                  compacting: labels.compacting,
                  clickToCompact: labels.clickToCompact,
                  justNow: labels.justNow,
                  minutesAgo: labels.minutesAgo,
                  hoursAgo: labels.hoursAgo,
                  daysAgo: labels.daysAgo,
                }}
              />
              {thinking ? (
                <>
                  <button
                    onClick={handleSend}
                    disabled={!input.trim() && pendingImages.length === 0 && pendingFiles.length === 0}
                    title={labels.queue}
                    className={studioVariant ? "chat-composer-icon-btn" : "chat-composer-text-btn"}
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                    {!studioVariant && labels.queue}
                  </button>
                  <button
                    onClick={onStop}
                    title={labels.stop}
                    className="chat-composer-text-btn is-danger"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    {!studioVariant && labels.stop}
                  </button>
                </>
              ) : (
                <button
                  onClick={handleSend}
                  disabled={!input.trim() && pendingImages.length === 0 && pendingFiles.length === 0}
                  className="chat-send-fab"
                  title={labels.send}
                  aria-label={labels.send}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span className="chat-send-label">{labels.send}</span>
                </button>
              )}
            </div>
          </div>
        </div>
        {!studioVariant || composerBottomSlot ? (
          <div className="chat-composer-foot">
            {composerBottomSlot}
            {!studioVariant &&
              (() => {
                // "+" stays visible; the rest hide in a tray that slides out from the "…" button on hover.
                const footButtons = React.Children.toArray(
                  (headerActionButtons as React.ReactElement<{ children?: React.ReactNode }>).props.children
                );
                return (
                  <div className="chat-foot-actions">
                    {footButtons[0]}
                    <div className="chat-foot-more-wrap">
                      <button type="button" className="chat-foot-more" aria-label="Ещё действия" title="Ещё действия">
                        <Ellipsis className="w-3.5 h-3.5" />
                      </button>
                      <div className="chat-foot-tray">{footButtons.slice(1)}</div>
                    </div>
                  </div>
                );
              })()}
          </div>
        ) : null}
      </div>

      {!studioVariant && (
        <div className="chat-mini-flanks">
          <MiniAgentRail
            side="left"
            panelKey={miniAgentPanelKey}
            rootPath={rootPath}
            panelId={panelId || null}
            messages={messages}
            providers={providers}
            models={models}
            selectedModelId={selectedModelId ?? null}
            reasoningEffort={reasoningEffort}
          />
          <MiniAgentRail
            side="right"
            panelKey={miniAgentPanelKey}
            rootPath={rootPath}
            panelId={panelId || null}
            messages={messages}
            providers={providers}
            models={models}
            selectedModelId={selectedModelId ?? null}
            reasoningEffort={reasoningEffort}
          />
        </div>
      )}

      {dragActive && (
        <div className="chat-drop-overlay" aria-hidden>
          <div className="chat-drop-overlay-card">
            <Paperclip className="chat-drop-overlay-icon" />
            <span className="min-w-0">
              <span className="chat-drop-overlay-title">Отпустите, чтобы прикрепить к этому чату</span>
              <span className="chat-drop-overlay-hint">
                Изображения и текстовые файлы · до {CHAT_FILE_MAX_FILES} шт.
              </span>
            </span>
          </div>
        </div>
      )}


      {lightbox && (
        <ChatImageLightbox
          images={lightbox.images}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onIndexChange={(next) => setLightbox((prev) => (prev ? { ...prev, index: next } : prev))}
        />
      )}
    </div>
  );
};
export { ChatPanel };
