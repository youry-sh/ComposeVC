import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  Loader2,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Send,
  Square,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import ModelPicker from "../chat/ui/ModelPicker";
import ReasoningEffortSlider from "../chat/ui/ReasoningEffortSlider";
import MarkdownContent from "../../shared/markdown/MarkdownContent";
import { StudioAsciiLogo } from "./StudioAsciiLogo";
import { StudioThinkingIndicator } from "./StudioThinkingIndicator";
import {
  AgentToolProgress,
  ChatMessage,
  ChatRequestMessage,
  ChatSessionSummary,
  ProviderConfig,
  ReasoningEffort,
} from "../../types";
import { supportsReasoningEffort } from "../../utils/reasoningEffort";
import { countTokens } from "../../utils/tokenCount";
import {
  CHAT_FILE_ACCEPT,
  ChatFileAttachment,
  buildAttachedFilesBlock,
  decodeTextBuffer,
  formatFileSize,
  isImageFile,
} from "../../utils/chatAttachments";

interface StudioChatProps {
  modeKey: "video" | "stylebook";
  rootPath: string | null;
  sessionRoot: string;
  projectName?: string;
  sessionId: string | null;
  selectedModelId: string | null;
  providerConfig: ProviderConfig;
  placeholder: string;
  composerTopSlot?: React.ReactNode;
  getStudioContext: () => Record<string, unknown>;
  onPersist: (patch: { sessionId?: string | null; selectedModelId?: string | null }) => void;
  onAfterSend?: () => void;
}

interface LiveStep {
  id: string;
  toolName: string;
  subtitle?: string;
  status: "running" | "done" | "error";
  durationMs?: number;
}

/* ── Live turn log: assistant text and tool calls interleaved, like the coding chat ── */
type LiveItem =
  | { kind: "text"; id: string; text: string }
  | { kind: "tool"; id: string; name: string; sub?: string; status: "running" | "done" | "error"; durationMs?: number };

const TOOL_TITLES: Record<string, string> = {
  bash: "Команда",
  bash_read: "Команда",
  wsl: "Команда",
  read_file: "Читаю файл",
  read_image: "Смотрю кадр",
  "read-image": "Смотрю кадр",
  write_file: "Пишу файл",
  create_file: "Создаю файл",
  edit_file: "Правлю файл",
  list_dir: "Смотрю папку",
  grep: "Ищу в коде",
  web_search: "Ищу в сети",
  web_fetch: "Открываю страницу",
  think: "Думаю",
  memory_search: "Вспоминаю",
  todo_write: "Обновляю план",
};

function parseToolInput(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "object") return raw as Record<string, unknown>;
  try {
    const v = JSON.parse(String(raw));
    return v && typeof v === "object" ? v : { value: String(raw) };
  } catch {
    return { value: String(raw) };
  }
}

/** Human title + short detail for a tool call (kit commands get their own names). */
function describeTool(name: string, rawInput: unknown): { title: string; sub?: string } {
  const input = parseToolInput(rawInput);
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = input[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };
  const cmd = pick("command", "cmd", "script");
  if (cmd) {
    if (/render\.mjs/.test(cmd)) return { title: /--preview/.test(cmd) ? "Превью кадров" : "Рендер видео", sub: cmd.match(/--out\s+(\S+)/)?.[1] };
    if (/direct\.mjs/.test(cmd)) return { title: /--from-text/.test(cmd) ? "План из текста" : "Монтаж плана" };
    if (/study\.mjs/.test(cmd)) return { title: "Изучаю кадры", sub: cmd.split(/\s+/).find((p) => /\.(mp4|mov|webm|mkv)"?$/.test(p))?.replace(/"/g, "") };
    if (/^\s*ff(mpeg|probe)\b/.test(cmd)) return { title: /ffprobe/.test(cmd) ? "Проверяю видео" : "FFmpeg", sub: cmd.slice(0, 90) };
  }
  const base = TOOL_TITLES[name] || name.replace(/_/g, " ");
  const path = pick("path", "file_path", "filePath", "target", "dir", "directory");
  const sub = cmd || path || pick("query", "url", "pattern", "value");
  return { title: base, sub: sub ? (sub.length > 96 ? `${sub.slice(0, 95)}…` : sub) : undefined };
}

const turnKey = (msgId: string) => `cvc-studio-turn:${msgId}`;
function readTurnLog(msgId: string): LiveItem[] | null {
  try {
    const raw = window.localStorage.getItem(turnKey(msgId));
    return raw ? (JSON.parse(raw) as LiveItem[]) : null;
  } catch {
    return null;
  }
}

const StudioToolRow: React.FC<{ title: string; sub?: string; status: "running" | "done" | "error"; durationMs?: number }> = ({
  title,
  sub,
  status,
  durationMs,
}) => (
  <div className={`tool-row studio-tool-row is-${status === "running" ? "running" : status === "error" ? "fail" : "done"}`}>
    <div className="tool-line">
      {status === "running" ? <span className="tool-live-pulse" /> : <Wrench className="tool-wrench-ico w-3.5 h-3.5" />}
      <span className="tool-human-title">{title}</span>
      {sub ? <span className="studio-tool-sub">{sub}</span> : null}
      {status === "error" ? <span className="tool-fail-badge">ошибка</span> : null}
      {durationMs != null && status !== "running" ? (
        <span className="studio-tool-ms">{durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${durationMs}ms`}</span>
      ) : null}
    </div>
  </div>
);

/** Renders a turn log: interim answers as text, tool calls as rows. */
const StudioTurnLog: React.FC<{ items: LiveItem[]; dimText?: boolean }> = ({ items, dimText }) => (
  <div className="studio-turn-log">
    {items.map((it) =>
      it.kind === "text" ? (
        <div key={it.id} className={`studio-turn-text chat-assistant-body${dimText ? " is-interim" : ""}`}>
          <MarkdownContent content={it.text} />
        </div>
      ) : (
        <StudioToolRow key={it.id} title={describeTool(it.name, it.sub).title} sub={describeTool(it.name, it.sub).sub} status={it.status} durationMs={it.durationMs} />
      )
    )}
  </div>
);

export const StudioChat: React.FC<StudioChatProps> = ({
  modeKey,
  rootPath,
  sessionRoot,
  projectName = "Studio",
  sessionId: initialSessionId,
  selectedModelId: initialSelectedModelId,
  providerConfig,
  placeholder,
  composerTopSlot,
  getStudioContext,
  onPersist,
  onAfterSend,
}) => {
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initialSessionId);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;

  const [selectedModelId, setSelectedModelId] = useState<string | null>(
    () => initialSelectedModelId || providerConfig.selectedModelId || providerConfig.models[0]?.id || null
  );
  useEffect(() => {
    if (!selectedModelId && providerConfig.models.length > 0) {
      const fallback = initialSelectedModelId || providerConfig.selectedModelId || providerConfig.models[0]?.id || null;
      if (fallback) setSelectedModelId(fallback);
    }
  }, [providerConfig, selectedModelId, initialSelectedModelId]);

  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>("high");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  const [input, setInput] = useState("");
  const [pendingFiles, setPendingFiles] = useState<ChatFileAttachment[]>([]);
  const [pendingImages, setPendingImages] = useState<Array<{ id: string; name: string; dataUrl: string }>>([]);

  const [thinking, setThinking] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | undefined>(undefined);
  const [liveText, setLiveText] = useState("");
  const [liveSteps, setLiveSteps] = useState<LiveStep[]>([]);
  const [liveItems, setLiveItems] = useState<LiveItem[]>([]);
  const liveItemsRef = useRef<LiveItem[]>([]);
  const pendingArchiveRef = useRef<LiveItem[] | null>(null);
  const [turnLogs, setTurnLogs] = useState<Record<string, LiveItem[]>>({});
  const updateItems = (fn: (prev: LiveItem[]) => LiveItem[]) =>
    setLiveItems((prev) => {
      const next = fn(prev);
      liveItemsRef.current = next;
      return next;
    });
  const [expandedToolsMsg, setExpandedToolsMsg] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [contextLimit, setContextLimit] = useState<number>(200000);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const getStudioContextRef = useRef(getStudioContext);
  getStudioContextRef.current = getStudioContext;

  // Load model context limit
  useEffect(() => {
    if (!selectedModelId) return;
    const m = providerConfig.models.find((item) => item.id === selectedModelId);
    if (m?.contextLimit) setContextLimit(m.contextLimit);
    window.lopster?.getModelLimits?.(selectedModelId).then((limits: any) => {
      if (limits?.contextLimit && Number.isFinite(limits.contextLimit)) {
        setContextLimit(limits.contextLimit);
      }
    }).catch(() => {});
  }, [selectedModelId, providerConfig.models]);

  const refreshSessions = useCallback(async () => {
    try {
      const pageRes = await window.lopster?.listChatSessionsPage?.(sessionRoot, { page: 1, pageSize: 50 });
      const list = pageRes?.sessions || (await window.lopster?.listChatSessions?.(sessionRoot)) || [];
      setSessions(Array.isArray(list) ? list : []);
    } catch {
      /* ignore */
    }
  }, [sessionRoot]);

  const loadSession = useCallback(
    async (sid: string | null) => {
      if (!sid) {
        setMessages([]);
        return;
      }
      try {
        const loaded = await window.lopster?.loadChatSession?.(sessionRoot, sid);
        if (loaded && Array.isArray(loaded.messages)) {
          const mapped: ChatMessage[] = loaded.messages.map((m: any, idx: number) => ({
            id: m.id || `m_${sid}_${idx}`,
            role: m.role,
            content: typeof m.content === "string" ? m.content : JSON.stringify(m.content || ""),
            timestamp: m.timestamp || Date.now(),
            ...(m.images ? { images: m.images } : {}),
            ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
          }));
          setMessages(mapped);
        }
      } catch {
        /* ignore */
      }
    },
    [sessionRoot]
  );

  useEffect(() => {
    void refreshSessions();
    if (activeSessionId) {
      void loadSession(activeSessionId);
    }
  }, [sessionRoot, refreshSessions, activeSessionId, loadSession]);

  // Subscribe to agent progress and run-state for this Studio session
  useEffect(() => {
    const unsubProgress = window.lopster?.onAgentProgress?.((progress: AgentToolProgress) => {
      const sid = activeSessionIdRef.current;
      if (!sid || progress.sessionId !== sid) return;

      if (progress.type === "assistant_text") {
        const p = progress as any;
        const text = typeof p.text === "string" ? p.text : "";
        const isDelta = p.delta === true;
        if (text) {
          setLiveText((prev) => (isDelta ? prev + text : text));
          updateItems((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.kind === "text") {
              return [...prev.slice(0, -1), { ...last, text: isDelta ? last.text + text : text }];
            }
            return [...prev, { kind: "text", id: `t_${prev.length}_${Date.now()}`, text }];
          });
        }
      } else if (progress.type === "status") {
        if (progress.status) setStatusLabel(progress.status);
      } else if (progress.type === "tool_start") {
        const p = progress as any;
        const toolName = String(p.toolName || p.name || "tool");
        const stepId = String(progress.toolCallId || `${toolName}_${Date.now()}`);
        const rawInput = p.input ?? p.args ?? p.arguments;
        const inputStr = typeof rawInput === "string" ? rawInput : rawInput ? JSON.stringify(rawInput) : "";
        setStatusLabel(describeTool(toolName, rawInput).title);
        setLiveSteps((prev) => [...prev, { id: stepId, toolName, status: "running" }]);
        updateItems((prev) => [...prev, { kind: "tool", id: stepId, name: toolName, sub: inputStr, status: "running" }]);
      } else if (progress.type === "tool_end") {
        const stepId = String(progress.toolCallId || "");
        const endName = String((progress as any).toolName || (progress as any).name || "");
        updateItems((prev) =>
          prev.map((it) =>
            it.kind === "tool" && (it.id === stepId || (!stepId && it.name === endName && it.status === "running"))
              ? { ...it, status: progress.ok === false ? "error" : "done", durationMs: progress.durationMs }
              : it
          )
        );
        setLiveSteps((prev) =>
          prev.map((s) =>
            s.id === stepId || (!stepId && s.toolName === progress.toolName && s.status === "running")
              ? {
                  ...s,
                  status: progress.ok === false ? "error" : "done",
                  durationMs: progress.durationMs,
                }
              : s
          )
        );
      }
    });

    const unsubState = window.lopster?.onAgentRunState?.((state: { sessionId: string; running: boolean }) => {
      const sid = activeSessionIdRef.current;
      if (!sid || state.sessionId !== sid) return;
      setThinking(Boolean(state.running));
      if (!state.running) {
        setStatusLabel(undefined);
        pendingArchiveRef.current = liveItemsRef.current.length ? liveItemsRef.current : null;
        liveItemsRef.current = [];
        setLiveItems([]);
        setLiveText("");
        setLiveSteps([]);
        void loadSession(sid);
        void refreshSessions();
      }
    });

    return () => {
      unsubProgress?.();
      unsubState?.();
    };
  }, [loadSession, refreshSessions]);

  // Auto-scroll to bottom on new messages or live output
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, liveText, liveSteps.length, thinking]);

  // Stable textarea height without jumping
  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const prevTop = el.scrollTop;
    el.style.height = "auto";
    const h = Math.max(42, Math.min(el.scrollHeight, 150));
    el.style.height = `${h}px`;
    el.style.overflowY = el.scrollHeight > 150 ? "auto" : "hidden";
    if (el.scrollHeight > 150) el.scrollTop = prevTop;
  }, []);

  useEffect(() => {
    syncTextareaHeight();
  }, [input, syncTextareaHeight]);

  const handleNewChat = useCallback(async () => {
    setErrorBanner(null);
    setLiveText("");
    setLiveSteps([]);
    setThinking(false);
    const created = await window.lopster?.createChatSession?.(sessionRoot);
    const newId = created?.sessionId || null;
    setActiveSessionId(newId);
    activeSessionIdRef.current = newId;
    setMessages([]);
    onPersist({ sessionId: newId });
    void refreshSessions();
  }, [sessionRoot, onPersist, refreshSessions]);

  const handleSelectSession = useCallback(
    async (sid: string) => {
      setErrorBanner(null);
      setActiveSessionId(sid);
      activeSessionIdRef.current = sid;
      onPersist({ sessionId: sid });
      setHistoryOpen(false);
      await loadSession(sid);
    },
    [loadSession, onPersist]
  );

  const handleDeleteSession = useCallback(
    async (sid: string) => {
      await window.lopster?.deleteChatSession?.(sessionRoot, sid);
      if (activeSessionIdRef.current === sid) {
        setActiveSessionId(null);
        activeSessionIdRef.current = null;
        setMessages([]);
        onPersist({ sessionId: null });
      }
      void refreshSessions();
    },
    [sessionRoot, onPersist, refreshSessions]
  );

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    for (const file of Array.from(fileList)) {
      if (isImageFile(file)) {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            setPendingImages((prev) => [
              ...prev,
              { id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, name: file.name, dataUrl: reader.result as string },
            ]);
          }
        };
        reader.readAsDataURL(file);
      } else {
        const buf = await file.arrayBuffer();
        const text = decodeTextBuffer(buf);
        setPendingFiles((prev) => [
          ...prev,
          {
            id: `file_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            name: file.name,
            size: file.size,
            kind: "text",
            text,
          },
        ]);
      }
    }
  };

  const dispatchMessage = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed && pendingFiles.length === 0 && pendingImages.length === 0) return;
      if (!selectedModelId) {
        setErrorBanner("Выберите модель внизу панели ввода.");
        return;
      }

      setErrorBanner(null);
      let sid = activeSessionIdRef.current;
      if (!sid) {
        const created = await window.lopster?.createChatSession?.(sessionRoot);
        sid = created?.sessionId || null;
        if (sid) {
          setActiveSessionId(sid);
          activeSessionIdRef.current = sid;
          onPersist({ sessionId: sid });
        }
      }

      const filesBlock = pendingFiles.length > 0 ? buildAttachedFilesBlock(pendingFiles) : "";
      const fullContent = [trimmed, filesBlock].filter(Boolean).join("\n\n");
      const imgsToSend = pendingImages.map((img) => ({
        id: img.id,
        name: img.name,
        dataUrl: img.dataUrl,
        mimeType: "image/png",
      }));

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}`,
        role: "user",
        content: fullContent,
        timestamp: Date.now(),
        ...(imgsToSend.length > 0 ? { images: imgsToSend as any } : {}),
      };

      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      setInput("");
      setPendingFiles([]);
      setPendingImages([]);
      setThinking(true);
      setLiveText("");
      setLiveSteps([]);
      setStatusLabel("Подготовка");
      onAfterSend?.();

      const requestMessages: ChatRequestMessage[] = nextHistory
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
          ...(m.images ? { images: m.images } : {}),
        }));

      try {
        const res = await window.lopster?.sendChatRequest?.({
          modelId: selectedModelId,
          messages: requestMessages,
          rootPath,
          sessionRoot,
          projectName,
          sessionId: sid,
          agentMode: "lopster",
          reasoningEffort,
          studioContext: getStudioContextRef.current(),
        });

        if (res?.sessionId && res.sessionId !== sid) {
          setActiveSessionId(res.sessionId);
          activeSessionIdRef.current = res.sessionId;
          onPersist({ sessionId: res.sessionId });
        }
        await loadSession(res?.sessionId || sid);
        void refreshSessions();
      } catch (err: any) {
        setErrorBanner(err?.message || "Ошибка запроса к модели");
      } finally {
        setThinking(false);
        setStatusLabel(undefined);
        setLiveText("");
        setLiveSteps([]);
      }
    },
    [
      pendingFiles,
      pendingImages,
      selectedModelId,
      sessionRoot,
      messages,
      rootPath,
      projectName,
      reasoningEffort,
      onPersist,
      onAfterSend,
      loadSession,
      refreshSessions,
    ]
  );

  const selectedModel = useMemo(
    () => providerConfig.models.find((m) => m.id === selectedModelId) || null,
    [providerConfig.models, selectedModelId]
  );
  const selectedProvider = useMemo(
    () => (selectedModel ? providerConfig.providers.find((p) => p.id === selectedModel.providerId) || null : null),
    [providerConfig.providers, selectedModel]
  );
  const showEffort = Boolean(selectedModel && selectedProvider && supportsReasoningEffort(selectedModel, selectedProvider));

  const usedTokens = useMemo(
    () => messages.reduce((acc, m) => acc + countTokens(String(m.content || "")), 0) + countTokens(liveText),
    [messages, liveText]
  );
  const usagePct = Math.min(100, Math.round((usedTokens / Math.max(1, contextLimit)) * 100));

  const filteredSessions = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return sessions.filter((s) => !q || (s.title || "").toLowerCase().includes(q));
  }, [sessions, historySearch]);

  useEffect(() => {
    const pending = pendingArchiveRef.current;
    if (!pending) return;
    const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
    if (!lastAssistant) return;
    pendingArchiveRef.current = null;
    const finalText = String(typeof lastAssistant.content === "string" ? lastAssistant.content : "").trim();
    const items = pending.filter((it) => !(it.kind === "text" && it.text.trim() === finalText));
    if (!items.length) return;
    setTurnLogs((prev) => ({ ...prev, [lastAssistant.id]: items }));
    try {
      window.localStorage.setItem(turnKey(lastAssistant.id), JSON.stringify(items.slice(-200)));
    } catch {
      /* storage full — log stays for this session */
    }
  }, [messages]);

  const visibleMessages = useMemo(
    () => messages.filter((m) => m.role === "user" || m.role === "assistant"),
    [messages]
  );

  return (
    <div className="studio-chat-theme flex flex-col h-full w-full overflow-hidden relative">
      {/* Minimal Studio Chat Header: New + History + status */}
      <div className="chat-header-bar flex items-center justify-between shrink-0">
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => void handleNewChat()} className="studio-chat-hdr-btn">
            <Plus className="w-3.5 h-3.5" />
            <span>Новый чат</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void refreshSessions();
              setHistoryOpen((v) => !v);
            }}
            className={`studio-chat-hdr-btn ${historyOpen ? "is-active" : ""}`}
          >
            <History className="w-3.5 h-3.5" />
            <span>История</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-500">
          <span className={`w-1.5 h-1.5 rounded-full ${thinking ? "bg-white animate-pulse" : "bg-zinc-600"}`} />
          <span>{thinking ? "в работе" : "готов"}</span>
        </div>
      </div>

      {/* History Modal Overlay */}
      {historyOpen && (
        <div
          className="absolute inset-0 top-9 z-40 bg-black/80 backdrop-blur-sm p-3 flex flex-col"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setHistoryOpen(false);
          }}
        >
          <div className="rounded-lg border border-white/15 bg-[#141413] flex flex-col max-h-full overflow-hidden shadow-2xl">
            <div className="h-9 px-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200">
                История ({modeKey === "video" ? "Video Studio" : "Style Book Studio"})
              </span>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="text-zinc-500 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-2 border-b border-white/[0.06]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Поиск по чатам..."
                  className="w-full h-7 pl-8 pr-2 rounded bg-black border border-white/10 text-xs text-zinc-200 outline-none focus:border-white/30"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {filteredSessions.length === 0 ? (
                <div className="text-xs text-zinc-500 text-center py-6">Нет сохранённых чатов</div>
              ) : (
                filteredSessions.map((s) => {
                  const isAct = s.sessionId === activeSessionId;
                  return (
                    <div
                      key={s.sessionId}
                      className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-md cursor-pointer transition-colors ${
                        isAct ? "bg-white/[0.11] text-white" : "hover:bg-white/[0.05] text-zinc-300"
                      }`}
                      onClick={() => void handleSelectSession(s.sessionId)}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium truncate">{s.title || "Без названия"}</div>
                        <div className="text-[10px] font-mono text-zinc-500">
                          {new Date(s.updatedAt || Date.now()).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteSession(s.sessionId);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-white/10 text-zinc-500 hover:text-red-400 cursor-pointer"
                        title="Удалить чат"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Messages Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-4 space-y-4">
        {visibleMessages.length === 0 && !thinking ? (
          <div className="h-full flex items-center justify-center">
            <StudioAsciiLogo />
          </div>
        ) : (
          visibleMessages.map((msg) => {
            const isUser = msg.role === "user";
            const msgTools = Array.isArray((msg as any).toolCalls) ? (msg as any).toolCalls : [];
            const turnLog = msg.role !== "user" ? turnLogs[msg.id] || readTurnLog(msg.id) : null;
            const isToolsOpen = expandedToolsMsg[msg.id] ?? true;

            if (isUser) {
              return (
                <div key={msg.id} className="flex flex-col items-end gap-1 group">
                  <div className="max-w-[88%] px-3.5 py-2.5 rounded-xl bg-[#161615] border border-white/[0.11] text-[12.5px] leading-[1.55] text-zinc-100 whitespace-pre-wrap break-words shadow-sm">
                    {typeof msg.content === "string" ? msg.content : ""}
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity pr-1">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(String(msg.content || ""));
                        setCopiedId(msg.id);
                        setTimeout(() => setCopiedId(null), 1200);
                      }}
                      className="p-1 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                      title="Копировать"
                    >
                      {copiedId === msg.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void dispatchMessage(String(msg.content || ""))}
                      className="p-1 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                      title="Повторить запрос"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex flex-col gap-2 group">
                {(turnLog?.length || msgTools.length > 0) && (
                  <div className="studio-turn">
                    <button
                      type="button"
                      onClick={() => setExpandedToolsMsg((prev) => ({ ...prev, [msg.id]: !(prev[msg.id] ?? true) }))}
                      className="studio-turn-toggle"
                    >
                      {isToolsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                      <span>Ход работы</span>
                      <span className="studio-turn-count">
                        {turnLog ? turnLog.filter((it) => it.kind === "tool").length : msgTools.length} шагов
                      </span>
                    </button>
                    {isToolsOpen &&
                      (turnLog ? (
                        <StudioTurnLog items={turnLog} dimText />
                      ) : (
                        <div className="studio-turn-log">
                          {msgTools.map((tc: any, idx: number) => {
                            const nm = String(tc.name || tc.toolName || "tool");
                            const d = describeTool(nm, tc.input ?? tc.arguments ?? tc.args);
                            return <StudioToolRow key={tc.id || idx} title={d.title} sub={d.sub} status={tc.ok === false ? "error" : "done"} />;
                          })}
                        </div>
                      ))}
                  </div>
                )}

                <div className="text-[13px] leading-[1.62] text-zinc-200 chat-assistant-body">
                  <MarkdownContent content={typeof msg.content === "string" ? msg.content : ""} />
                </div>

                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(String(msg.content || ""));
                      setCopiedId(msg.id);
                      setTimeout(() => setCopiedId(null), 1200);
                    }}
                    className="p-1 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                    title="Копировать ответ"
                  >
                    {copiedId === msg.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              </div>
            );
          })
        )}

        {/* Live Streaming Turn */}
        {thinking && (
          <div className="flex flex-col gap-2">
            {liveItems.length > 0 && <StudioTurnLog items={liveItems} />}
            <StudioThinkingIndicator label={statusLabel} toolCount={liveSteps.length} />
          </div>
        )}

        {errorBanner && (
          <div className="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11px] text-red-200 flex items-start justify-between gap-2">
            <span>{errorBanner}</span>
            <button type="button" onClick={() => setErrorBanner(null)} className="text-red-300 hover:text-white cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Unified Monolithic Studio Composer */}
      <div className="chat-input-dock shrink-0">
        <div className="chat-composer-shell">
          {composerTopSlot}

          {(pendingFiles.length > 0 || pendingImages.length > 0) && (
            <div className="px-3 pt-2 flex flex-wrap gap-1.5">
              {pendingFiles.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.07] border border-white/15 text-[10px] font-mono text-zinc-200"
                >
                  <span>{f.name}</span>
                  <span className="text-zinc-500">({formatFileSize(f.size)})</span>
                  <button
                    type="button"
                    onClick={() => setPendingFiles((p) => p.filter((x) => x.id !== f.id))}
                    className="text-zinc-400 hover:text-white cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
              {pendingImages.map((img) => (
                <span
                  key={img.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.07] border border-white/15 text-[10px] font-mono text-zinc-200"
                >
                  <span>{img.name}</span>
                  <button
                    type="button"
                    onClick={() => setPendingImages((p) => p.filter((x) => x.id !== img.id))}
                    className="text-zinc-400 hover:text-white cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="chat-composer-field">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (!thinking) void dispatchMessage(input);
                }
              }}
              placeholder={placeholder}
              rows={1}
              className="w-full bg-transparent px-3 pt-2.5 pb-2 text-[12.5px] leading-[19px] text-zinc-100 placeholder-zinc-600 resize-none outline-none"
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept={`${CHAT_FILE_ACCEPT},image/*`}
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files);
              e.target.value = "";
            }}
          />

          <div className="chat-composer-toolbar">
            <div className="chat-chip-row relative">
              <ModelPicker
                open={modelMenuOpen}
                onOpenChange={setModelMenuOpen}
                providers={providerConfig.providers}
                models={providerConfig.models}
                selectedModelId={selectedModelId || undefined}
                onSelectModel={(mid) => {
                  setSelectedModelId(mid);
                  onPersist({ selectedModelId: mid });
                }}
                labels={{
                  selectModel: "Выбрать модель",
                  noModelsConfigured: "Модели не настроены",
                  searchModels: "Поиск модели...",
                  noModelsFound: "Модель не найдена",
                }}
              />
              {showEffort && (
                <ReasoningEffortSlider
                  value={reasoningEffort}
                  onChange={setReasoningEffort}
                  disabled={thinking}
                />
              )}
            </div>

            <div className="chat-composer-actions">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Прикрепить файлы или изображения"
                className="w-[26px] h-[26px] rounded-[6px] inline-flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5" />
              </button>

              <span
                className="text-[10px] font-mono text-zinc-500 px-1"
                title={`Контекст: ${usedTokens.toLocaleString()} / ${contextLimit.toLocaleString()} токенов`}
              >
                {usagePct}%
              </span>

              {thinking ? (
                <button
                  type="button"
                  onClick={() => {
                    if (activeSessionIdRef.current) {
                      void window.lopster?.stopGeneration?.(activeSessionIdRef.current);
                    }
                  }}
                  title="Остановить"
                  className="h-[26px] w-[26px] rounded-[6px] bg-red-500/20 border border-red-500/40 text-red-300 hover:bg-red-500/30 inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim() && pendingFiles.length === 0 && pendingImages.length === 0}
                  onClick={() => void dispatchMessage(input)}
                  title="Отправить"
                  className="h-[26px] w-[26px] rounded-[6px] bg-white text-black hover:bg-zinc-200 disabled:opacity-30 inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
