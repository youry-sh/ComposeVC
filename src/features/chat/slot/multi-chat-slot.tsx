import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ChatPanel, { LiveTimelineItem } from "../panel/ChatPanel";
import { ChevronDown, FolderOpen } from "lucide-react";
import type { SkillScoutView } from "../ui/SkillScoutBar";
import type { MemoryDigView } from "../ui/MemoryDigBar";
import {
  AgentToolProgress,
  ChatImageAttachment,
  ChatMessage,
  ChatRequestMessage,
  ChatSessionSummary,
  CompactionInfo,
  MainAgentMode,
  ProviderConfig,
  ReasoningEffort,
  TodoItem,
  TurnStats,
} from "../../../types";
import {
  countMessagesTokens,
  countTokens,
  SYSTEM_PROMPT_OVERHEAD_ESTIMATE,
} from "../../../utils/tokenCount";
import {
  DEFAULT_REASONING_EFFORT,
  normalizeReasoningEffortValue,
} from "../../../utils/reasoningEffort";
import { CONTEXT_METRICS_EVENT } from "../../coding/StatusBar";
import { buildUserRequestContent } from "./multi-slot-persist";
import { emptyLiveState, UI_PROGRESS_FLUSH_MS } from "./max-live-tool-activity";
import { applyProgressToLiveState } from "./apply-progress-to-live-state";
import { projectNameFromPath } from "./labels";
import { toRequestMessages } from "./build-context-clog";
import { toVisibleChatMessages } from "./to-visible-chat-messages";
import type { PendingChatSend, QueuedChatMessage, SessionLiveState } from "./multi-slot-persist";
import type { MultiChatSlotProps } from "./labels";
import { usePanelLevers } from "./use-panel-levers";

/** Tracks which mounted MultiChatSlot owns a given sessionId so a pending run in
 *  another column never hijacks progress/run-state broadcasts from a sibling slot. */
const claimedSessionOwners = new Map<string, string>();

const MultiChatSlot: React.FC<MultiChatSlotProps> = ({
  slotId,
  rootPath: initialRootPath,
  sessionRoot: initialSessionRoot = null,
  sessionId: initialSessionId,
  selectedModelId: initialSelectedModelId,
  reasoningEffort: initialReasoningEffort,
  onPersist,
  onStatusChange,
  providerConfig,
  labels,
  index,
  focused = false,
  emptyLogo = null,
  folderLocked = false,
  skillsScout = false,
  onToggleSkillsScout,
  hideHeader = false,
  studioVariant = false,
  composerTopSlot,
  getExtraChatRequestFields,
  onAfterSend,
}) => {
  const getExtraFieldsRef = useRef(getExtraChatRequestFields);
  getExtraFieldsRef.current = getExtraChatRequestFields;
  const onAfterSendRef = useRef(onAfterSend);
  onAfterSendRef.current = onAfterSend;
  const [rootPath, setRootPath] = useState<string | null>(initialRootPath);
  const [projectName, setProjectName] = useState(() => projectNameFromPath(initialRootPath));
  useEffect(() => {
    setRootPath(initialRootPath);
    setProjectName(projectNameFromPath(initialRootPath));
  }, [initialRootPath]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initialSessionId);
  const [oneShotBySession, setOneShotBySession] = useState<Record<string, boolean>>({});
  const oneShotBySessionRef = useRef<Record<string, boolean>>({});
  const [activeOneShot, setActiveOneShot] = useState(false);
  /** Per-chat skill-scout flag; chats without an own entry follow the shell lever. */
  const [skillScoutBySession, setSkillScoutBySession] = useState<Record<string, boolean>>({});
  const skillScoutBySessionRef = useRef<Record<string, boolean>>({});
  const [activeSkillScout, setActiveSkillScout] = useState(skillsScout);
  /** Live background skill scout for the visible chat (scan + final skill list). */
  const [activeSkillScoutView, setActiveSkillScoutView] = useState<SkillScoutView | null>(null);
  /** Live memory dig card for the visible chat. */
  const [activeMemoryDigView, setActiveMemoryDigView] = useState<MemoryDigView | null>(null);
  const {
    memoryLever,
    memoryLeverRef,
    memoryMinutes,
    memoryMinutesRef,
    changeMemoryMinutes,
    toggleMemoryLever,
    confirmOnMemory,
    toggleConfirmOnMemory,
    compactLever,
    compactLeverRef,
    compactTokens,
    compactTokensRef,
    changeCompactTokens,
    toggleCompactLever,
  } = usePanelLevers(slotId);
  /**
   * A send held before it reached this chat: the memory lever is on and the panel
   * asks for confirmation. Nothing is committed until the user sends or rejects.
   */
  const [pendingSend, setPendingSend] = useState<PendingChatSend | null>(null);
  const pendingSendRef = useRef<PendingChatSend | null>(null);
  pendingSendRef.current = pendingSend;
  /** Live executor for a confirmed send — bound right after executeSendMessage. */
  const executeSendRef = useRef<(
    content: string,
    options?: { images?: ChatImageAttachment[]; skipAutoInsert?: boolean; skipMemory?: boolean }
  ) => Promise<void>>(async () => {});
  const discardPendingSend = useCallback(() => {
    const pending = pendingSendRef.current;
    setPendingSend(null);
    // Hand the text back to the composer the user sent it from.
    if (!pending?.text) return;
    requestAnimationFrame(() => {
      window.dispatchEvent(
        new CustomEvent("composevc-fill-composer", { detail: { text: pending.text, panelId: slotId } })
      );
    });
  }, [slotId]);
  /** The held text sat in the composer while the bar was up: take it back out once
   * the request actually leaves, otherwise confirming leaves a copy to send twice. */
  const clearComposerAfterPending = useCallback(() => {
    requestAnimationFrame(() => {
      window.dispatchEvent(
        new CustomEvent("composevc-fill-composer", { detail: { text: "", panelId: slotId } })
      );
    });
  }, [slotId]);
  const sendPendingWithoutMemory = useCallback(() => {
    const pending = pendingSendRef.current;
    if (!pending) return;
    // «Без памяти» applies to THIS request only. Do not touch the lever or its
    // persisted value: the next message must still ask/inherit exactly as before.
    // skipMemory makes executeSendMessage ignore the lever for this one run.
    setPendingSend(null);
    clearComposerAfterPending();
    // executeSendMessage is declared below; the ref is bound on every render.
    void executeSendRef.current(pending.content, {
      images: pending.images,
      skipAutoInsert: true,
      skipMemory: true,
    });
  }, [clearComposerAfterPending]);
  const sendPendingWithMemory = useCallback(() => {
    const pending = pendingSendRef.current;
    if (!pending) return;
    setPendingSend(null);
    clearComposerAfterPending();
    void executeSendRef.current(pending.content, { images: pending.images, skipAutoInsert: true });
  }, [clearComposerAfterPending]);
  const [runningBySession, setRunningBySession] = useState<Record<string, boolean>>({});
  const runningBySessionRef = useRef<Record<string, boolean>>({});
  // Runs that were already in flight when this slot mounted (user left Coding and came
  // back). Their sendChatRequest promise belonged to the old instance, so the final
  // transcript is pulled from disk when the backend reports the run finished.
  const resumedRunsRef = useRef<Set<string>>(new Set());
  const [thinking, setThinking] = useState(false);
  const [toolActivity, setToolActivity] = useState<AgentToolProgress[]>([]);
  const toolActivityRef = useRef<AgentToolProgress[]>([]);
  /** Images inspected by vision tools during the current turn (mirror of live state). */
  const [visionImages, setVisionImages] = useState<ChatImageAttachment[]>([]);
  const [assistantDrafts, setAssistantDrafts] = useState<string[]>([]);
  const assistantDraftsRef = useRef<string[]>([]);
  const [liveTimeline, setLiveTimeline] = useState<LiveTimelineItem[]>([]);
  const liveTimelineRef = useRef<LiveTimelineItem[]>([]);
  /** Ephemeral think/reasoning — live only, never written into messages. */
  const [thinkingDraft, setThinkingDraft] = useState<string | null>(null);
  const thinkingDraftRef = useRef<string | null>(null);
  const [messageQueue, setMessageQueue] = useState<QueuedChatMessage[]>([]);
  const messageQueuesRef = useRef<Map<string, QueuedChatMessage[]>>(new Map());
  /** Per-session live UI cache — keeps progress/history when switching chats mid-run. */
  const sessionLiveRef = useRef<Map<string, SessionLiveState>>(new Map());
  /** Monotonic per-session revision bumped on every direct write to sessionLiveRef
   *  (IPC progress, apply, send, compact) so stale React effects never clobber newer live state. */
  const liveCacheVersionRef = useRef<Map<string, number>>(new Map());
  const [liveStateVersion, setLiveStateVersion] = useState(0);
  const liveStateVersionRef = useRef(0);
  /** Monotonic sequence guard for async session switches/loads so stale IPC responses
   *  cannot overwrite a chat the user already switched to. */
  const sessionSwitchSeqRef = useRef(0);
  const bumpLiveVersion = (sid: string): number => {
    const next = (liveCacheVersionRef.current.get(sid) || 0) + 1;
    liveCacheVersionRef.current.set(sid, next);
    if (sid && !sid.startsWith("pending-")) {
      claimedSessionOwners.set(sid, slotId);
    }
    return next;
  };
  /** Temp "pending-…" run id still awaiting the backend-resolved session id. */
  const pendingRunRef = useRef<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [compactionBanner, setCompactionBanner] = useState<CompactionInfo | null>(null);
  const [compactNotice, setCompactNotice] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [contextTokens, setContextTokens] = useState<number | null>(null);
  const [resolvedContextLimit, setResolvedContextLimit] = useState<number | null>(null);
  const [promptTokenEstimate, setPromptTokenEstimate] = useState<number | null>(null);
  const [agentTodos, setAgentTodos] = useState<TodoItem[]>([]);
  // Per-panel model/mode (independent across MultiIDE columns)
  const [selectedModelId, setSelectedModelId] = useState<string | null>(
    () => initialSelectedModelId || providerConfig.selectedModelId || null
  );
  const [agentMode] = useState<MainAgentMode>("lopster");
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(() =>
    initialReasoningEffort
      ? normalizeReasoningEffortValue(initialReasoningEffort)
      : DEFAULT_REASONING_EFFORT
  );
  const [agentStatusLabel, setAgentStatusLabel] = useState<string | null>(null);
  const [retryInfo, setRetryInfo] = useState<{ attempt: number; maxRetries: number } | null>(null);

  const messagesRef = useRef<ChatMessage[]>([]);
  const activeSessionIdRef = useRef<string | null>(initialSessionId);
  const rootPathRef = useRef<string | null>(initialRootPath);
  const historyRootRef = useRef<string | null>(initialSessionRoot || initialRootPath);
  const selectedModelIdRef = useRef<string | null>(selectedModelId);
  const agentModeRef = useRef<MainAgentMode>(agentMode);
  const reasoningEffortRef = useRef<ReasoningEffort>(reasoningEffort);
  /** Coalesce delayed queue drains so the next turn waits for paint of the finished answer. */
  const queueDrainTimersRef = useRef<Map<string, number>>(new Map());

  type SessionAutoInsert = { enabled: boolean; messages: string[]; messageEnabled: boolean[] };
  type AutoInsertStore = {
    enabled: boolean;
    messages: string[];
    messageEnabled?: boolean[];
    panels?: Record<string, { enabled: boolean }>;
    rev?: number;
  };
  type AutoInsertOp =
    | { type: "setPanel"; panelId: string; enabled: boolean }
    | { type: "add"; text: string }
    | { type: "remove"; index: number; text: string }
    | { type: "setMessage"; index: number; text: string; enabled: boolean };
  type AutoInsertSaveResult = { ok?: boolean; conflict?: boolean; store?: AutoInsertStore };
  /** Live local truth for auto-insert — sends and the modal read this ref. */
  const sessionAutoInsertRef = useRef<SessionAutoInsert>({ enabled: true, messages: [], messageEnabled: [] });
  const [sessionAutoInsert, setSessionAutoInsert] = useState<SessionAutoInsert>(sessionAutoInsertRef.current);
  /** Newest store revision seen; older snapshots arriving late are ignored. */
  const autoInsertRevRef = useRef(0);

  /**
   * Adopt a store snapshot (from disk or from another chat's write). The message
   * list is shared by every panel; the on/off switch is this panel's own entry
   * in `panels` (falling back to the old app-wide flag for panels never toggled).
   */
  const adoptAutoInsertStore = useCallback((store: AutoInsertStore | null | undefined) => {
    if (!store || typeof store !== "object") return;
    const rev = Number(store.rev);
    if (Number.isFinite(rev) && rev > 0) {
      const nextRev = Math.floor(rev);
      if (nextRev < autoInsertRevRef.current) return; // older snapshot — keep the newer state
      autoInsertRevRef.current = nextRev;
    }
    const messages = Array.isArray(store.messages)
      ? store.messages.filter((message) => typeof message === "string")
      : [];
    // Stores written before per-message switches have no flags: everything is on.
    const flags = Array.isArray(store.messageEnabled) ? store.messageEnabled : [];
    const panel = store.panels?.[slotId];
    const next: SessionAutoInsert = {
      enabled: panel ? panel.enabled !== false : store.enabled !== false,
      messages,
      messageEnabled: messages.map((_, index) => flags[index] !== false),
    };
    sessionAutoInsertRef.current = next;
    setSessionAutoInsert(next);
  }, [slotId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const store = (await window.lopster?.readAutoInsertStore?.()) as AutoInsertStore | undefined;
        if (!store || cancelled) return;
        adoptAutoInsertStore(store);
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [adoptAutoInsertStore]);

  // The message list is shared by every chat and panel: follow writes that
  // happened anywhere (adds, removals, ticks) instead of a mount-time snapshot.
  useEffect(() => {
    const unsubscribe = window.lopster?.onAutoInsertChanged?.((store) => {
      adoptAutoInsertStore(store as AutoInsertStore | null);
    });
    return () => { if (typeof unsubscribe === "function") unsubscribe(); };
  }, [adoptAutoInsertStore]);

  /**
   * Send one edit as an op. The main process applies it to the current store
   * under a lock, so a removal in one panel can never be resurrected by another
   * panel that still held the older list.
   */
  const saveAutoInsert = useCallback(async (op: AutoInsertOp) => {
    try {
      const result = (await window.lopster?.saveAutoInsert?.({ op })) as AutoInsertSaveResult | boolean | undefined;
      if (result && typeof result === "object" && result.store) adoptAutoInsertStore(result.store);
    } catch {
      /* bridge/disk failure — keep the optimistic local state */
    }
  }, [adoptAutoInsertStore]);

  const applySessionAutoInsert = useCallback((next: SessionAutoInsert) => {
    sessionAutoInsertRef.current = next;
    setSessionAutoInsert(next);
  }, []);

  useEffect(() => {
    if (!activeSessionId || activeSessionId !== activeSessionIdRef.current) return;
    const latestVer = liveCacheVersionRef.current.get(activeSessionId) || 0;
    if (liveStateVersion < latestVer) return;
    messagesRef.current = messages;
    const prev = sessionLiveRef.current.get(activeSessionId) || emptyLiveState();
    sessionLiveRef.current.set(activeSessionId, { ...prev, messages });
  }, [messages, activeSessionId, liveStateVersion]);

  useEffect(() => {
    rootPathRef.current = rootPath;
    historyRootRef.current = initialSessionRoot || rootPath;
  }, [rootPath, initialSessionRoot]);

  useEffect(() => {
    let cancelled = false;
    const configured = providerConfig.models.find((item) => item.id === selectedModelId)?.contextLimit;
    setResolvedContextLimit(Number(configured) > 0 ? Number(configured) : null);
    void window.lopster?.getModelLimits?.(selectedModelId).then((limits) => {
      if (!cancelled && Number(limits?.context) > 0) setResolvedContextLimit(Number(limits.context));
    }).catch(() => {
      // Keep model metadata fallback when the catalog is unavailable.
    });
    return () => { cancelled = true; };
  }, [selectedModelId, providerConfig.models]);

  useEffect(() => {
    selectedModelIdRef.current = selectedModelId;
  }, [selectedModelId]);

  useEffect(() => {
    agentModeRef.current = agentMode;
  }, [agentMode]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
    if (activeSessionId && !activeSessionId.startsWith("pending-")) {
      claimedSessionOwners.set(activeSessionId, slotId);
    }
    setMessageQueue(messageQueuesRef.current.get(activeSessionId || "") || []);
    setThinking(Boolean(activeSessionId && runningBySession[activeSessionId]));
    setActiveOneShot(Boolean(activeSessionId && oneShotBySession[activeSessionId]));
    setActiveSkillScout(skillsScout);
  }, [activeSessionId, runningBySession, oneShotBySession, skillsScout, slotId]);

  // Feed the shell rail: whether ANY session of this panel is streaming (so a
  // background panel still shows "think"), plus how many chats it holds.
  useEffect(() => {
    onStatusChange?.(slotId, {
      running: Object.values(runningBySession).some(Boolean),
      sessionCount: sessions.length,
    });
  }, [runningBySession, sessions.length, slotId, onStatusChange]);

  // Keep active-session live meta in the per-session cache so switches restore progress UI.
  // Never write back if activeSessionId already moved on or if IPC/direct updates advanced
  // sessionLiveRef past the render version — otherwise a stale render wipes running tools.
  useEffect(() => {
    if (!activeSessionId || activeSessionId !== activeSessionIdRef.current) return;
    const latestVer = liveCacheVersionRef.current.get(activeSessionId) || 0;
    if (liveStateVersion < latestVer) return;
    const prev = sessionLiveRef.current.get(activeSessionId) || emptyLiveState();
    sessionLiveRef.current.set(activeSessionId, {
      ...prev,
      toolActivity,
      assistantDrafts,
      liveTimeline,
      thinkingDraft,
      agentTodos,
      contextTokens,
      compactionBanner,
      agentStatusLabel,
      retryInfo,
      compacting,
      skillScout: activeSkillScoutView,
      memoryDig: activeMemoryDigView,
    });
    toolActivityRef.current = toolActivity;
    assistantDraftsRef.current = assistantDrafts;
    liveTimelineRef.current = liveTimeline;
    thinkingDraftRef.current = thinkingDraft;
  }, [
    activeSessionId,
    liveStateVersion,
    toolActivity,
    assistantDrafts,
    liveTimeline,
    thinkingDraft,
    agentTodos,
    contextTokens,
    compactionBanner,
    agentStatusLabel,
    retryInfo,
    compacting,
    activeSkillScoutView,
    activeMemoryDigView,
  ]);

  const persist = useCallback(
    (
      path: string | null = rootPathRef.current,
      sessionId: string | null = activeSessionIdRef.current,
      modelId: string | null = selectedModelIdRef.current,
      mode: MainAgentMode = agentModeRef.current,
      effort: ReasoningEffort = reasoningEffortRef.current
    ) => {
      onPersist({
        id: slotId,
        rootPath: path,
        sessionId,
        selectedModelId: modelId,
        agentMode: mode,
        reasoningEffort: effort,
      });
    },
    [onPersist, slotId]
  );

  // If panel has no model yet, pick the global/first model once configs load — then persist.
  useEffect(() => {
    if (selectedModelId) return;
    const fallback = providerConfig.selectedModelId || providerConfig.models[0]?.id || null;
    if (!fallback) return;
    setSelectedModelId(fallback);
    selectedModelIdRef.current = fallback;
    persist(rootPathRef.current, activeSessionIdRef.current, fallback, agentModeRef.current);
  }, [providerConfig.selectedModelId, providerConfig.models, selectedModelId, persist]);

  const handleSelectModel = useCallback(
    (modelId: string) => {
      setSelectedModelId(modelId);
      selectedModelIdRef.current = modelId;
      persist(rootPathRef.current, activeSessionIdRef.current, modelId, agentModeRef.current);
    },
    [persist]
  );

  const handleSelectReasoningEffort = useCallback(
    (effort: ReasoningEffort) => {
      const next = normalizeReasoningEffortValue(effort);
      setReasoningEffort(next);
      reasoningEffortRef.current = next;
      persist(
        rootPathRef.current,
        activeSessionIdRef.current,
        selectedModelIdRef.current,
        agentModeRef.current,
        next
      );
    },
    [persist]
  );

  const markSessionRunning = (sessionId: string, running: boolean) => {
    const prev = runningBySessionRef.current;
    let next: Record<string, boolean>;
    if (running) {
      if (prev[sessionId]) return;
      next = { ...prev, [sessionId]: true };
    } else {
      if (!prev[sessionId]) return;
      next = { ...prev };
      delete next[sessionId];
    }
    runningBySessionRef.current = next;
    setRunningBySession(next);
  };

  const syncSessionQueue = (sessionId: string, next: QueuedChatMessage[]) => {
    if (!sessionId) return;
    if (next.length === 0) messageQueuesRef.current.delete(sessionId);
    else messageQueuesRef.current.set(sessionId, next);
    if (sessionId === activeSessionIdRef.current) setMessageQueue(next);
  };

  const clearMessageQueue = (sessionId?: string | null) => {
    const sid = sessionId ?? activeSessionIdRef.current;
    if (!sid) {
      setMessageQueue([]);
      return;
    }
    syncSessionQueue(sid, []);
  };

  const enqueueMessage = (
    content: string,
    sessionId?: string | null,
    images?: ChatImageAttachment[]
  ) => {
    const sid = sessionId ?? activeSessionIdRef.current;
    if (!sid) return;
    const item: QueuedChatMessage = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      content,
      images: images?.length ? images : undefined,
    };
    const prev = messageQueuesRef.current.get(sid) || [];
    syncSessionQueue(sid, [...prev, item]);
  };

  const removeQueuedMessage = (id: string) => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;
    const prev = messageQueuesRef.current.get(sid) || [];
    syncSessionQueue(
      sid,
      prev.filter((item) => item.id !== id)
    );
  };

  const editQueuedMessage = (id: string, content: string) => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;
    const prev = messageQueuesRef.current.get(sid) || [];
    syncSessionQueue(
      sid,
      prev.map((item) => (item.id === id ? { ...item, content } : item))
    );
  };

  /**
   * "В ход": hand a queued message to the turn that is running right now. The
   * agent picks it up before its next step and does it on top of the current
   * task; if the turn ends first, the item simply stays queued for the next turn.
   */
  const injectQueuedMessage = async (id: string) => {
    const sid = activeSessionIdRef.current;
    if (!sid || !runningBySessionRef.current[sid]) return;
    const item = (messageQueuesRef.current.get(sid) || []).find((entry) => entry.id === id);
    if (!item || item.injecting) return;
    const mark = (injecting: boolean) =>
      syncSessionQueue(
        sid,
        (messageQueuesRef.current.get(sid) || []).map((entry) => (entry.id === id ? { ...entry, injecting } : entry))
      );
    mark(true);
    try {
      const result = await window.lopster?.injectChatMessage?.(sid, {
        id: item.id,
        text: item.content,
        content: buildUserRequestContent(item.content, item.images),
        images: item.images,
      });
      if (!result?.ok) mark(false);
    } catch {
      mark(false);
    }
  };

  const clearAssistantDrafts = () => {
    assistantDraftsRef.current = [];
    setAssistantDrafts([]);
    liveTimelineRef.current = [];
    setLiveTimeline([]);
    thinkingDraftRef.current = null;
    setThinkingDraft(null);
  };

  const snapshotActiveSessionLive = () => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;
    const prev = sessionLiveRef.current.get(sid);
    const cacheVer = liveCacheVersionRef.current.get(sid) || 0;
    // If IPC progress has already advanced sessionLiveRef beyond the last UI flush,
    // keep the fresher cache intact instead of clobbering it with stale UI refs.
    if (prev && cacheVer > liveStateVersionRef.current) {
      if (messagesRef.current.length > prev.messages.length) {
        sessionLiveRef.current.set(sid, { ...prev, messages: messagesRef.current });
      }
      return;
    }
    const base = prev || emptyLiveState();
    sessionLiveRef.current.set(sid, {
      ...base,
      messages: messagesRef.current,
      toolActivity: toolActivityRef.current,
      assistantDrafts: assistantDraftsRef.current,
      liveTimeline: liveTimelineRef.current,
      thinkingDraft: thinkingDraftRef.current,
      // Keep agent task list when switching chats mid-turn / after fail.
      agentTodos: base.agentTodos,
    });
  };

  /**
   * The backend can resolve a temp "pending-…" run to a real session id (it creates
   * the session when the request carries sessionId:null). Bind the run + live cache
   * to that resolved id so progress events and the final answer keep flowing into
   * the visible chat instead of being dropped as "unknown session".
   */
  const adoptPendingRun = (resolvedId: string) => {
    const temp = pendingRunRef.current;
    if (!temp || temp === resolvedId) return;
    const existingOwner = claimedSessionOwners.get(resolvedId);
    if (existingOwner && existingOwner !== slotId) return;
    pendingRunRef.current = null;
    claimedSessionOwners.set(resolvedId, slotId);
    const live = sessionLiveRef.current.get(temp);
    if (live) {
      sessionLiveRef.current.delete(temp);
      sessionLiveRef.current.set(resolvedId, live);
      const ver = liveCacheVersionRef.current.get(temp) || 0;
      liveCacheVersionRef.current.delete(temp);
      liveCacheVersionRef.current.set(resolvedId, Math.max(ver, liveCacheVersionRef.current.get(resolvedId) || 0) + 1);
    }
    if (activeSessionIdRef.current === null || activeSessionIdRef.current === temp) {
      activeSessionIdRef.current = resolvedId;
      setActiveSessionId(resolvedId);
      persist(rootPathRef.current, resolvedId);
    }
  };

  const applyLiveStateToUi = (state: SessionLiveState, sessionId: string, running: boolean) => {
    messagesRef.current = state.messages;
    setMessages(state.messages);
    toolActivityRef.current = state.toolActivity;
    setToolActivity(state.toolActivity);
    setVisionImages(state.visionImages || []);
    assistantDraftsRef.current = state.assistantDrafts;
    setAssistantDrafts(state.assistantDrafts);
    liveTimelineRef.current = state.liveTimeline;
    setLiveTimeline(state.liveTimeline);
    thinkingDraftRef.current = state.thinkingDraft || null;
    setThinkingDraft(state.thinkingDraft || null);
    setAgentTodos(state.agentTodos);
    // Full token figure: prefer saved session count; if missing, compute from messages + overhead
    let tokens = state.contextTokens;
    if (!(typeof tokens === "number" && tokens > 0) && state.messages?.length) {
      tokens =
        countMessagesTokens(toRequestMessages(state.messages)) +
        (promptTokenEstimate ?? SYSTEM_PROMPT_OVERHEAD_ESTIMATE);
    }
    setContextTokens(typeof tokens === "number" && tokens > 0 ? tokens : state.contextTokens);
    setCompactionBanner(state.compactionBanner);
    setAgentStatusLabel(state.agentStatusLabel);
    setRetryInfo(state.retryInfo);
    setActiveSkillScoutView(state.skillScout);
    setActiveMemoryDigView(state.memoryDig ?? null);
    // Never rehydrate "compacting" when session is not actually running (stuck after quit mid-compact)
    const showCompacting = Boolean(state.compacting && running);
    setCompacting(showCompacting);
    if (state.compacting && !running && sessionId) {
      sessionLiveRef.current.set(sessionId, { ...state, compacting: false, contextTokens: tokens ?? state.contextTokens });
      bumpLiveVersion(sessionId);
    }
    const ver = sessionId ? liveCacheVersionRef.current.get(sessionId) || 0 : 0;
    liveStateVersionRef.current = ver;
    setLiveStateVersion(ver);
    setMessageQueue(messageQueuesRef.current.get(sessionId) || []);
    setThinking(running);
  };

  const cacheSessionFromDisk = (
    sessionId: string,
    messages: ChatMessage[],
    contextTokens: number | null
  ) => {
    // Don't wipe live progress if this session is mid-run or already has live state cached.
    const existing = sessionLiveRef.current.get(sessionId);
    const isRunning = Boolean(runningBySessionRef.current[sessionId]);
    if (
      existing &&
      (isRunning ||
        existing.toolActivity.length > 0 ||
        existing.liveTimeline.length > 0 ||
        existing.assistantDrafts.length > 0 ||
        Boolean(existing.thinkingDraft) ||
        existing.compacting ||
        Boolean(existing.retryInfo) ||
        Boolean(existing.agentStatusLabel) ||
        Boolean(existing.skillScout) ||
        Boolean(existing.memoryDig))
    ) {
      sessionLiveRef.current.set(sessionId, {
        ...existing,
        messages: messages.length >= existing.messages.length ? messages : existing.messages,
        contextTokens: contextTokens ?? existing.contextTokens,
      });
      bumpLiveVersion(sessionId);
      return;
    }
    sessionLiveRef.current.set(sessionId, {
      ...emptyLiveState(),
      messages,
      contextTokens,
    });
    bumpLiveVersion(sessionId);
  };

  const rememberOneShotFlags = (list: ChatSessionSummary[]) => {
    if (!Array.isArray(list) || list.length === 0) return;
    const next = { ...oneShotBySessionRef.current };
    let changed = false;
    for (const item of list) {
      if (!item?.sessionId) continue;
      const flag = item.oneShot === true;
      if (next[item.sessionId] !== flag) {
        next[item.sessionId] = flag;
        changed = true;
      }
    }
    if (!changed) return;
    oneShotBySessionRef.current = next;
    setOneShotBySession(next);
  };

  const setSessionOneShotFlag = (sessionId: string | null | undefined, enabled: boolean) => {
    if (!sessionId) return;
    const next = { ...oneShotBySessionRef.current, [sessionId]: enabled === true };
    oneShotBySessionRef.current = next;
    setOneShotBySession(next);
    if (sessionId === activeSessionIdRef.current) setActiveOneShot(enabled === true);
  };

  const rememberSkillScoutFlags = (list: ChatSessionSummary[]) => {
    if (!Array.isArray(list) || list.length === 0) return;
    const next = { ...skillScoutBySessionRef.current };
    let changed = false;
    for (const item of list) {
      if (!item?.sessionId) continue;
      const flag = item.skillScout === true;
      if (next[item.sessionId] !== flag) {
        next[item.sessionId] = flag;
        changed = true;
      }
    }
    if (!changed) return;
    skillScoutBySessionRef.current = next;
    setSkillScoutBySession(next);
  };

  const setSessionSkillScoutFlag = (sessionId: string | null | undefined, enabled: boolean) => {
    if (!sessionId) return;
    const next = { ...skillScoutBySessionRef.current, [sessionId]: enabled === true };
    skillScoutBySessionRef.current = next;
    setSkillScoutBySession(next);
    if (sessionId === activeSessionIdRef.current) setActiveSkillScout(enabled === true);
  };

  /**
   * Skills lever of THIS panel — `slot.skillsScout`, the same flag the lever in
   * the pane corner toggles. The per-session meta is still remembered (so an old
   * chat keeps its saved value), but it never overrides the panel switch: one
   * lever, one meaning, for every chat of the panel.
   */
  const isSkillScoutEnabled = (_sessionId: string | null | undefined) => skillsScout;

  const refreshSessions = async (path: string | null) => {
    // Keep the slot state light: history itself loads its requested page on demand.
    // This refresh still supplies flags for the recent chats used by the live panel.
    const result = await window.lopster?.listChatSessionsPage?.(path, { page: 1, pageSize: 20 });
    const list = result?.sessions || (await window.lopster?.listChatSessions(path)) || [];
    setSessions(list);
    rememberOneShotFlags(list);
    rememberSkillScoutFlags(list);
    return list;
  };

  const refreshPromptTokenEstimate = async (path: string | null, name?: string) => {
    try {
      const tokens = await window.lopster?.estimateContextTokens(path, name ?? projectName, slotId);
      setPromptTokenEstimate(typeof tokens === "number" ? tokens : null);
    } catch {
      setPromptTokenEstimate(null);
    }
  };

  const loadSession = async (path: string | null, sessionId?: string | null) => {
    const seq = ++sessionSwitchSeqRef.current;
    // `active.json` is shared by every terminal that opens the same folder.
    // Never fall back to it here: an empty slot must stay empty rather than
    // silently adopting the session selected by a neighbouring slot.
    let session = sessionId
      ? await window.lopster?.loadChatSession(path, sessionId)
      : null;
    if (seq !== sessionSwitchSeqRef.current) return;
    if (!session && sessionId && path !== rootPathRef.current) {
      session = await window.lopster?.loadChatSession(rootPathRef.current, sessionId);
      if (seq !== sessionSwitchSeqRef.current) return;
    }
    if (!session && sessionId) {
      // The bridge can still be warming up on app start — retry once before
      // concluding the file is gone.
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      if (seq !== sessionSwitchSeqRef.current) return;
      session = await window.lopster?.loadChatSession(path, sessionId);
      if (seq !== sessionSwitchSeqRef.current) return;
    }
    // A requested id that still is not on disk keeps its binding: the slot stays
    // on that chat (the next save recreates the file atomically under the same
    // id) instead of dropping to null and spawning a brand-new chat.
    const sid = session?.sessionId ?? sessionId ?? null;
    const visible = session?.messages?.length
      ? toVisibleChatMessages(session.messages, session.sessionId, session.updatedAt)
      : [];
    const tokens =
      typeof session?.contextTokens === "number" && session.contextTokens > 0 ? session.contextTokens : null;

    setActiveSessionId(sid);
    activeSessionIdRef.current = sid;
    if (sid) setSessionOneShotFlag(sid, session?.oneShot === true);
    else setActiveOneShot(false);
    if (sid) setSessionSkillScoutFlag(sid, session?.skillScout === true);
    else setActiveSkillScout(skillsScout);

    if (sid) {
      cacheSessionFromDisk(sid, visible, tokens);
      const live = sessionLiveRef.current.get(sid) || {
        ...emptyLiveState(),
        messages: visible,
        contextTokens: tokens,
      };
      applyLiveStateToUi(live, sid, Boolean(runningBySessionRef.current[sid]));
    } else {
      applyLiveStateToUi(emptyLiveState(), "", false);
    }

    await refreshSessions(path);
    void refreshPromptTokenEstimate(path);
    persist(path, sid);

    // Rehydrate running flags only for sessions this slot already knows
    // (active / live-cached / queued). Do NOT claim other MultiIDE columns' runs.
    try {
      const running = (await window.lopster?.listRunningChatSessions?.("coding")) || [];
      if (Array.isArray(running)) {
        for (const id of running) {
          if (typeof id !== "string" || !id) continue;
          const known =
            id === sid ||
            sessionLiveRef.current.has(id) ||
            messageQueuesRef.current.has(id) ||
            Boolean(runningBySessionRef.current[id]);
          if (known) {
            markSessionRunning(id, true);
            resumedRunsRef.current.add(id);
          }
        }
      }
    } catch {
      /* ignore */
    }
  };

  // Bootstrap from persisted slot
  useEffect(() => {
    void loadSession(initialSessionRoot || initialRootPath, initialSessionId || undefined);
    if (initialRootPath) {
      setProjectName(projectNameFromPath(initialRootPath));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear pending queue-drain timers on unmount so we don't send after the slot dies.
  useEffect(() => {
    return () => {
      for (const timer of queueDrainTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      queueDrainTimersRef.current.clear();
      for (const [sid, owner] of claimedSessionOwners.entries()) {
        if (owner === slotId) claimedSessionOwners.delete(sid);
      }
    };
  }, [slotId]);

  const reloadResumedSession = async (sid: string) => {
    let session = await window.lopster?.loadChatSession(historyRootRef.current, sid);
    if (!session && historyRootRef.current !== rootPathRef.current) {
      session = await window.lopster?.loadChatSession(rootPathRef.current, sid);
    }
    if (!session) return;
    const visible = toVisibleChatMessages(session.messages, session.sessionId, session.updatedAt);
    const tokens =
      typeof session.contextTokens === "number" && session.contextTokens > 0 ? session.contextTokens : null;
    sessionLiveRef.current.delete(sid);
    cacheSessionFromDisk(sid, visible, tokens);
    if (sid !== activeSessionIdRef.current) return;
    applyLiveStateToUi({ ...emptyLiveState(), messages: visible, contextTokens: tokens }, sid, false);
    void refreshSessions(historyRootRef.current);
  };
  const reloadResumedRef = useRef(reloadResumedSession);
  reloadResumedRef.current = reloadResumedSession;

  useEffect(() => {
    const unsub = window.lopster?.onAgentRunState?.((state) => {
      if (!state?.sessionId) return;
      // Studio runs share the same IPC channel; they never belong to a Coding slot.
      if (state.kind === "studio") return;
      // Track any session this slot already knows (active, running, queued, or live-cached).
      const sid = state.sessionId;
      if (pendingRunRef.current && state.running === true) adoptPendingRun(sid);
      const known =
        sid === activeSessionIdRef.current ||
        Boolean(runningBySessionRef.current[sid]) ||
        sessionLiveRef.current.has(sid) ||
        messageQueuesRef.current.has(sid);
      if (known) markSessionRunning(sid, Boolean(state.running));
      // Turn ended (stop/success/fail): never leave compact spinner stuck across re-entry
      if (state.running === false && resumedRunsRef.current.delete(sid)) {
        void reloadResumedRef.current(sid);
      }
      if (known && state.running === false) {
        const live = sessionLiveRef.current.get(sid);
        if (live?.compacting) {
          sessionLiveRef.current.set(sid, { ...live, compacting: false });
          bumpLiveVersion(sid);
        }
        if (sid === activeSessionIdRef.current) {
          setCompacting(false);
        }
      }
    });
    return () => unsub?.();
  }, []);

  useEffect(() => {
    let flushTimer: number | null = null;
    const dirtySessions = new Set<string>();

    const flushUi = () => {
      flushTimer = null;
      const activeSid = activeSessionIdRef.current;
      if (activeSid && dirtySessions.has(activeSid)) {
        const next = sessionLiveRef.current.get(activeSid);
        if (next) {
          const ver = liveCacheVersionRef.current.get(activeSid) || 0;
          liveStateVersionRef.current = ver;
          setLiveStateVersion(ver);
          toolActivityRef.current = next.toolActivity;
          assistantDraftsRef.current = next.assistantDrafts;
          liveTimelineRef.current = next.liveTimeline;
          thinkingDraftRef.current = next.thinkingDraft || null;
          setToolActivity(next.toolActivity);
          setVisionImages(next.visionImages || []);
          setAssistantDrafts(next.assistantDrafts);
          setLiveTimeline(next.liveTimeline);
          setThinkingDraft(next.thinkingDraft || null);
          setAgentTodos(next.agentTodos);
          if (typeof next.contextTokens === "number" && next.contextTokens > 0) {
            setContextTokens(next.contextTokens);
          }
          setCompacting(next.compacting);
          setRetryInfo(next.retryInfo);
          setActiveSkillScoutView(next.skillScout);
          setActiveMemoryDigView(next.memoryDig ?? null);
          if (next.agentStatusLabel !== undefined) {
            setAgentStatusLabel(next.agentStatusLabel);
          }
          messagesRef.current = next.messages;
          setMessages(next.messages);
        }
      }
      dirtySessions.clear();
    };

    const scheduleFlush = () => {
      if (flushTimer != null) return;
      flushTimer = window.setTimeout(flushUi, UI_PROGRESS_FLUSH_MS);
    };

    const unsubscribe = window.lopster?.onAgentProgress((progress) => {
      const sid = progress.sessionId || activeSessionIdRef.current;
      if (!sid) return;
      // Backend may have resolved a temp "pending-…" run to a real session id —
      // adopt it so this slot accepts the stream and the final answer.
      if (pendingRunRef.current) adoptPendingRun(sid);

      const known =
        sid === activeSessionIdRef.current ||
        Boolean(runningBySessionRef.current[sid]) ||
        sessionLiveRef.current.has(sid) ||
        messageQueuesRef.current.has(sid);
      if (!known) return;

      const prev = sessionLiveRef.current.get(sid) || emptyLiveState();
      const next = applyProgressToLiveState(prev, progress);
      sessionLiveRef.current.set(sid, next);
      bumpLiveVersion(sid);
      if (progress.type === "user_injected" && progress.injectId) {
        const queue = messageQueuesRef.current.get(sid) || [];
        if (queue.some((item) => item.id === progress.injectId)) {
          syncSessionQueue(sid, queue.filter((item) => item.id !== progress.injectId));
        }
      }

      if (
        progress.type === "status" &&
        progress.agentMode === "lopster"
      ) {
        if (typeof progress.label === "string" && progress.label) {
          const live = sessionLiveRef.current.get(sid);
          if (live) {
            sessionLiveRef.current.set(sid, { ...live, agentStatusLabel: progress.label });
            bumpLiveVersion(sid);
          }
        }
      }

      if (sid !== activeSessionIdRef.current) return;

      dirtySessions.add(sid);
      const urgent =
        progress.type === "tool_start" ||
        progress.type === "tool_end" ||
        progress.type === "todo_update" ||
        progress.type === "status" ||
        progress.type === "retry" ||
        progress.type === "compact_start" ||
        progress.type === "compact_end" ||
        progress.type === "subagent_status" ||
        progress.type === "skill_scout" ||
        progress.type === "memory_dig" ||
        progress.type === "user_injected" ||
        progress.type === "ask_user" ||
        progress.type === "ask_otp";
      if (urgent) {
        if (flushTimer != null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        flushUi();
      } else {
        scheduleFlush();
      }
    });
    return () => {
      if (flushTimer != null) window.clearTimeout(flushTimer);
      unsubscribe?.();
    };
  }, []);

  const applyCompactedMessages = (compactedMessages: ChatRequestMessage[], banner: CompactionInfo) => {
    let next = toVisibleChatMessages(compactedMessages, `compacted-${Date.now()}`);
    // Never drop the latest real user bubble when compact rewrites history mid-turn.
    const prevUser = [...messagesRef.current].reverse().find((m) => m.role === "user" && m.content?.trim());
    const hasUser = next.some((m) => m.role === "user" && m.content?.trim());
    if (prevUser && !hasUser) {
      next = [
        prevUser,
        ...next,
      ];
    }
    messagesRef.current = next;
    setMessages(next);
    setCompactionBanner(banner);
    // Keep a REAL full token number after compact — never null (ring must stay complete).
    const after =
      typeof banner.tokensAfter === "number" && banner.tokensAfter > 0
        ? banner.tokensAfter
        : countMessagesTokens(compactedMessages) + (promptTokenEstimate ?? SYSTEM_PROMPT_OVERHEAD_ESTIMATE);
    setContextTokens(after);
    const sid = activeSessionIdRef.current;
    if (sid) {
      const live = sessionLiveRef.current.get(sid) || emptyLiveState();
      sessionLiveRef.current.set(sid, {
        ...live,
        messages: next,
        contextTokens: after,
        compacting: false,
        compactionBanner: banner,
      });
    }
    window.setTimeout(() => setCompactionBanner(null), 5000);
  };

  const estimatedTokens = useMemo(() => {
    // Prefer authoritative session/provider count when present and positive.
    if (typeof contextTokens === "number" && contextTokens > 0) return contextTokens;
    // Full estimate: visible messages + system/prompt overhead (never partial "half ring").
    const msgTokens = countMessagesTokens(toRequestMessages(messages));
    const overhead = promptTokenEstimate ?? SYSTEM_PROMPT_OVERHEAD_ESTIMATE;
    return Math.max(0, msgTokens + overhead);
  }, [messages, promptTokenEstimate, contextTokens]);

  useEffect(() => {
    try {
      window.dispatchEvent(
        new CustomEvent(CONTEXT_METRICS_EVENT, {
          detail: { slotId, tokens: estimatedTokens },
        })
      );
    } catch {
      /* ignore */
    }
  }, [slotId, estimatedTokens]);

  const handleOpenFolder = async () => {
    try {
      const root = await window.lopster?.openFolder();
      if (!root?.path) return;

      // A folder's active.json is shared across all terminals. Reset this
      // slot to a fresh, unbound state before loading so it never inherits the
      // other terminal's active conversation for the same folder.
      snapshotActiveSessionLive();
      setRootPath(root.path);
      rootPathRef.current = root.path;
      setProjectName(root.name || projectNameFromPath(root.path));
      setActiveSessionId(null);
      activeSessionIdRef.current = null;
      setActiveOneShot(false);
      applyLiveStateToUi(emptyLiveState(), "", false);
      persist(root.path, null);
      await loadSession(root.path, null);
    } catch (error) {
      console.error("Failed to open workspace folder:", error);
    }
  };

  const handleCopySession = async () => {
    const sessionId = activeSessionIdRef.current;
    if (!sessionId) return;
    const result = await window.lopster?.copyChatSession(historyRootRef.current, sessionId);
    if (!result?.copied) console.error("Failed to copy chat session:", result?.error);
  };

  const handlePasteSession = async () => {
    const pasted = await window.lopster?.pasteChatSession(historyRootRef.current);
    if (!pasted) return;
    snapshotActiveSessionLive();
    setActiveSessionId(pasted.sessionId);
    activeSessionIdRef.current = pasted.sessionId;
    setSessionOneShotFlag(pasted.sessionId, pasted.oneShot === true);
    setSessionSkillScoutFlag(pasted.sessionId, pasted.skillScout === true);
    const visible = toVisibleChatMessages(pasted.messages || [], pasted.sessionId, pasted.updatedAt);
    const tokens = typeof pasted.contextTokens === "number" && pasted.contextTokens > 0 ? pasted.contextTokens : null;
    const live = { ...emptyLiveState(), messages: visible, contextTokens: tokens };
    sessionLiveRef.current.set(pasted.sessionId, live);
    applyLiveStateToUi(live, pasted.sessionId, false);
    clearMessageQueue(pasted.sessionId);
    await refreshSessions(historyRootRef.current);
    void refreshPromptTokenEstimate(historyRootRef.current);
    persist(rootPathRef.current, pasted.sessionId);
  };

  const deskWaitingRef = useRef(false);
  const deskSessionIdRef = useRef<string | null>(null);
  const reportDesk = (text: string) => {
    if (!deskWaitingRef.current) return;
    deskWaitingRef.current = false;
    const sid = deskSessionIdRef.current;
    const live = sid ? sessionLiveRef.current.get(sid) : undefined;
    const tail = (live?.messages || [])
      .filter((message) => message.role === "user")
      .slice(-4)
      .map((message) => String(message.content || "").replace(/\s+/g, " ").slice(0, 160))
      .join("\n");
    window.lopster?.deskReply?.({ text, context: tail });
  };

  const ensureDeskSession = async () => {
    const existing = deskSessionIdRef.current
      ? sessionLiveRef.current.get(deskSessionIdRef.current)
      : undefined;
    const polluted = (existing?.messages || []).some((message) =>
      String(message.content || "").includes("CLEAR")
    );
    if (deskSessionIdRef.current && !polluted) return deskSessionIdRef.current;
    deskSessionIdRef.current = null;
    const created = await window.lopster?.createChatSession(historyRootRef.current, {
      setActive: false,
      title: "Wallpaper",
    });
    const sid = created?.sessionId || null;
    if (!sid) return null;
    deskSessionIdRef.current = sid;
    sessionLiveRef.current.set(sid, emptyLiveState());
    return sid;
  };

  useEffect(() => {
    if (!focused) return;
    const offPrompt = window.lopster?.onDeskPrompt?.((payload) => {
      const text = String(payload?.text || "").trim();
      if (!text) return;
      void (async () => {
        const sid = await ensureDeskSession();
        if (!sid) return;
        deskWaitingRef.current = true;
        void executeSendMessage(text, { sessionId: sid, agentMode: "lopster", isolated: true });
      })();
    });
    const offClear = window.lopster?.onDeskClear?.(() => {
      deskWaitingRef.current = false;
      deskSessionIdRef.current = null;
      window.lopster?.deskReply?.({ text: "", context: "" });
    });
    return () => {
      offPrompt?.();
      offClear?.();
    };
  }, [focused]);

  const handleNewChat = async () => {
    const seq = ++sessionSwitchSeqRef.current;
    const created = await window.lopster?.createChatSession(historyRootRef.current);
    if (!created || seq !== sessionSwitchSeqRef.current) return;
    snapshotActiveSessionLive();
    setActiveSessionId(created.sessionId);
    activeSessionIdRef.current = created.sessionId;
    setSessionOneShotFlag(created.sessionId, created.oneShot === true);
    setSessionSkillScoutFlag(created.sessionId, created.skillScout === true);
    sessionLiveRef.current.set(created.sessionId, emptyLiveState());
    bumpLiveVersion(created.sessionId);
    applyLiveStateToUi(emptyLiveState(), created.sessionId, false);
    clearMessageQueue(created.sessionId);
    await refreshSessions(historyRootRef.current);
    void refreshPromptTokenEstimate(historyRootRef.current);
    persist(rootPath, created.sessionId);
  };

  const handleToggleOneShot = async () => {
    const sid = activeSessionIdRef.current;
    if (!sid || !window.lopster?.updateChatSessionMeta) return;
    const next = !(oneShotBySessionRef.current[sid] === true);
    setSessionOneShotFlag(sid, next);
    try {
      await window.lopster.updateChatSessionMeta(historyRootRef.current, sid, { oneShot: next });
      setSessions((prev) =>
        prev.map((s) => (s.sessionId === sid ? { ...s, oneShot: next } : s))
      );
    } catch (error) {
      setSessionOneShotFlag(sid, !next);
      console.error("Failed to update one-shot flag:", error);
    }
  };

  const handleSelectSession = async (sessionId: string) => {
    if (sessionId === activeSessionIdRef.current) return;
    const seq = ++sessionSwitchSeqRef.current;
    // Freeze current chat's live UI so we can restore it when switching back mid-run.
    snapshotActiveSessionLive();

    const cached = sessionLiveRef.current.get(sessionId);
    const isRunning = Boolean(runningBySessionRef.current[sessionId]);
    const hasLiveProgress = Boolean(
      cached &&
        (cached.toolActivity.length > 0 ||
          cached.liveTimeline.length > 0 ||
          cached.assistantDrafts.length > 0 ||
          Boolean(cached.thinkingDraft) ||
          cached.compacting ||
          Boolean(cached.retryInfo) ||
          Boolean(cached.agentStatusLabel) ||
          Boolean(cached.skillScout) ||
          Boolean(cached.memoryDig))
    );

    // While a session is running (or still has buffered live UI), restore memory — do not wipe with disk.
    if (cached && (isRunning || hasLiveProgress)) {
      setActiveSessionId(sessionId);
      activeSessionIdRef.current = sessionId;
      applyLiveStateToUi(cached, sessionId, isRunning);
      void refreshPromptTokenEstimate(historyRootRef.current);
      persist(historyRootRef.current, sessionId);
      return;
    }

    let session = await window.lopster?.loadChatSession(historyRootRef.current, sessionId);
    if (seq !== sessionSwitchSeqRef.current) return;
    if (!session && historyRootRef.current !== rootPathRef.current) {
      session = await window.lopster?.loadChatSession(rootPathRef.current, sessionId);
      if (seq !== sessionSwitchSeqRef.current) return;
    }
    if (!session) return;
    const visible = toVisibleChatMessages(session.messages, session.sessionId, session.updatedAt);
    const tokens =
      typeof session.contextTokens === "number" && session.contextTokens > 0 ? session.contextTokens : null;
    setActiveSessionId(session.sessionId);
    activeSessionIdRef.current = session.sessionId;
    setSessionOneShotFlag(session.sessionId, session.oneShot === true);
    cacheSessionFromDisk(session.sessionId, visible, tokens);
    const live = sessionLiveRef.current.get(session.sessionId) || {
      ...emptyLiveState(),
      messages: visible,
      contextTokens: tokens,
    };
    applyLiveStateToUi(live, session.sessionId, Boolean(runningBySessionRef.current[session.sessionId]));
    void refreshPromptTokenEstimate(historyRootRef.current);
    persist(historyRootRef.current, session.sessionId);
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (runningBySessionRef.current[sessionId]) {
      void window.lopster?.stopGeneration(sessionId);
      markSessionRunning(sessionId, false);
    }
    messageQueuesRef.current.delete(sessionId);
    sessionLiveRef.current.delete(sessionId);
    await window.lopster?.deleteChatSession(historyRootRef.current, sessionId);
    if (sessionId === activeSessionId) await handleNewChat();
    else await refreshSessions(historyRootRef.current);
  };

  const handleCompact = async () => {
    const modelId = selectedModelIdRef.current;
    if (compacting || messages.length === 0 || !modelId) return;
    const sid = activeSessionIdRef.current;
    setCompacting(true);
    setCompactNotice(null);
    if (sid) {
      const live = sessionLiveRef.current.get(sid) || emptyLiveState();
      sessionLiveRef.current.set(sid, { ...live, compacting: true });
    }
    try {
      const response = await window.lopster?.compactChat({
        messages: toRequestMessages(messages),
        modelId,
        rootPath,
        sessionId: activeSessionId,
      });
        if (response && response.removedCount > 0) {
        applyCompactedMessages(response.compactedMessages, {
          tokensBefore: response.tokensBefore,
          tokensAfter: response.tokensAfter,
          removedCount: response.removedCount,
        });
      } else {
        setCompactNotice({ text: labels.nothingToCompact, tone: "info" });
        window.setTimeout(() => setCompactNotice(null), 4000);
      }
    } catch (error) {
      setCompactNotice({
        text: `${labels.compactFailed}${error instanceof Error ? `: ${error.message}` : ""}`,
        tone: "error",
      });
      window.setTimeout(() => setCompactNotice(null), 6000);
    } finally {
      // ALWAYS clear compacting — including if app was mid-compact and user returns later
      setCompacting(false);
      if (sid) {
        const live = sessionLiveRef.current.get(sid) || emptyLiveState();
        sessionLiveRef.current.set(sid, { ...live, compacting: false });
      }
    }
  };

  /**
   * Start the next queued user message ONLY after the previous turn is fully done
   * and the final assistant bubbles have had a chance to paint.
   * Immediate drain felt like the next request "jumped" before the answer finished rendering.
   */
  const drainMessageQueue = (sessionId: string) => {
    if (!sessionId) return;
    const existing = queueDrainTimersRef.current.get(sessionId);
    if (existing) {
      window.clearTimeout(existing);
      queueDrainTimersRef.current.delete(sessionId);
    }

    // Wait for React commit + browser paint, then a short settle so the answer is visible
    // before the next turn starts (tools/status flash, scroll, etc.).
    const PAINT_SETTLE_MS = 450;
    const run = () => {
      queueDrainTimersRef.current.delete(sessionId);
      // Still running (another turn started) → leave queue alone.
      if (runningBySessionRef.current[sessionId]) return;
      const queue = messageQueuesRef.current.get(sessionId) || [];
      if (queue.length === 0) return;
      const [next, ...rest] = queue;
      syncSessionQueue(sessionId, rest);
      void executeSendMessage(next.content, { sessionId, images: next.images });
    };

    // Double rAF ≈ after layout/paint of the final messages we just setState'd.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const timer = window.setTimeout(run, PAINT_SETTLE_MS);
        queueDrainTimersRef.current.set(sessionId, timer);
      });
    });
  };

  /** This panel's own auto-insert switch — other panels keep theirs. */
  const handleToggleAutoInsert = useCallback(() => {
    const prev = sessionAutoInsertRef.current;
    const next = { ...prev, enabled: !prev.enabled };
    applySessionAutoInsert(next);
    void saveAutoInsert({ type: "setPanel", panelId: slotId, enabled: next.enabled });
  }, [applySessionAutoInsert, saveAutoInsert, slotId]);

  const handleAddAutoInsertMessage = useCallback((text: string) => {
    const prev = sessionAutoInsertRef.current;
    // New messages start switched ON.
    const next = {
      ...prev,
      messages: [...prev.messages, text],
      messageEnabled: [...prev.messages.map((_, i) => prev.messageEnabled[i] !== false), true],
    };
    applySessionAutoInsert(next);
    void saveAutoInsert({ type: "add", text });
  }, [applySessionAutoInsert, saveAutoInsert]);

  const handleRemoveAutoInsertMessage = useCallback((index: number) => {
    const prev = sessionAutoInsertRef.current;
    if (index < 0 || index >= prev.messages.length) return;
    const text = prev.messages[index];
    const flags = prev.messages.map((_, i) => prev.messageEnabled[i] !== false);
    const next = {
      ...prev,
      messages: prev.messages.filter((_, i) => i !== index),
      messageEnabled: flags.filter((_, i) => i !== index),
    };
    applySessionAutoInsert(next);
    void saveAutoInsert({ type: "remove", index, text });
  }, [applySessionAutoInsert, saveAutoInsert]);

  /** Per-message switch: unticked messages stay saved but are left out of sends. */
  const handleToggleAutoInsertMessage = useCallback((index: number) => {
    const prev = sessionAutoInsertRef.current;
    if (index < 0 || index >= prev.messages.length) return;
    const enabled = prev.messageEnabled[index] === false;
    const messageEnabled = prev.messages.map((_, i) => (i === index ? enabled : prev.messageEnabled[i] !== false));
    applySessionAutoInsert({ ...prev, messageEnabled });
    void saveAutoInsert({ type: "setMessage", index, text: prev.messages[index], enabled });
  }, [applySessionAutoInsert, saveAutoInsert]);

  const handleSendMessage = (content: string, images?: ChatImageAttachment[], options?: { skipAutoInsert?: boolean }) => {	    const trimmed = content.trim();
	    const imgs = images?.length ? images : undefined;
	    if (!trimmed && !imgs?.length) return;
	    const sid = activeSessionIdRef.current;
	    if (sid && runningBySessionRef.current[sid]) {
	      enqueueMessage(trimmed, sid, imgs);
	      return;
	    }
    // «Память» on + confirmation asked: hold the request above the composer.
    // Retries and auto-send inserts reach the chat directly, so they skip this.
    if (!options?.skipAutoInsert && confirmOnMemory && memoryLeverRef.current) {
      setPendingSend({ text: trimmed, content, images: imgs });
      // The shell already cleared the composer; give the text back so a rejected
      // send never loses it — nothing is committed to the chat until it is sent.
      if (trimmed) {
        requestAnimationFrame(() => {
          window.dispatchEvent(
            new CustomEvent("composevc-fill-composer", { detail: { text: trimmed, panelId: slotId } })
          );
        });
      }
      return;
    }
    // A send that actually goes out supersedes a request still held for confirmation.
    setPendingSend(null);
    void executeSendRef.current(trimmed, { images: imgs, skipAutoInsert: options?.skipAutoInsert });
  };
  const executeSendMessage = async (
    content: string,
    options?: {
      sessionId?: string | null;
      images?: ChatImageAttachment[];
      agentMode?: MainAgentMode;
      isolated?: boolean;
      skipAutoInsert?: boolean;
      /** One-shot «send without memory»: ignore the memory lever for this request only. */
      skipMemory?: boolean;
    }
  ) => {
    let effectiveContent = content;
    const sendImages = options?.images?.length ? options.images : undefined;

    const autoInsert = sessionAutoInsertRef.current;
    const enabled = autoInsert.enabled;
    // Only ticked messages are appended; unticked ones stay saved but are skipped.
    const enabledAutoInsertMessages = autoInsert.messages.filter(
      (_, index) => (autoInsert.messageEnabled || [])[index] !== false
    );
    if (!options?.skipAutoInsert && enabled && enabledAutoInsertMessages.length > 0) {
      effectiveContent = [effectiveContent, ...enabledAutoInsertMessages].filter(Boolean).join("\n\n");
    }

    let runSessionId = options?.sessionId || activeSessionIdRef.current;
    if (!runSessionId) {
      try {
        const created = await window.lopster?.createChatSession(historyRootRef.current);
        runSessionId = created?.sessionId || null;
        if (runSessionId) {
          setActiveSessionId(runSessionId);
          activeSessionIdRef.current = runSessionId;
          setSessionOneShotFlag(runSessionId, created?.oneShot === true);
          setSessionSkillScoutFlag(runSessionId, created?.skillScout === true);
          await refreshSessions(historyRootRef.current);
          persist(rootPath, runSessionId);
        }
      } catch (error) {
        console.error("Failed to create chat session:", error);
      }
    }
    if (!runSessionId) runSessionId = `pending-${Date.now().toString(16)}`;
    pendingRunRef.current = runSessionId.startsWith("pending-") ? runSessionId : null;
    // Mutable mirror of the run's session id — the backend can resolve a temp id
    // mid-run; updating this ref (not the let) keeps TS narrowing intact elsewhere.
    const runSessionRef: { current: string } = { current: runSessionId };

    const isViewingRunSession = () => activeSessionIdRef.current === runSessionRef.current;
    // Skills lever of this panel. Read once here so the run state can already
    // show "scout started" before the backend answers.
    const scoutEnabled = isSkillScoutEnabled(runSessionId);
    // «Память» lever, read once per send (toggling mid-run affects the next send).
    const memoryDigOn = memoryLeverRef.current && !options?.skipMemory;

    // One-shot: when this chat already has a finished transcript, wipe everything
    // before the next user turn so the model only sees the new request.
    const oneShotEnabled = oneShotBySessionRef.current[runSessionId] === true;
    if (oneShotEnabled && !runSessionId.startsWith("pending-")) {
      const liveBefore = sessionLiveRef.current.get(runSessionRef.current);
      const priorMessages = isViewingRunSession()
        ? messagesRef.current
        : liveBefore?.messages || [];
      if (priorMessages.length > 0) {
        try {
          await window.lopster?.clearChatSessionTranscript?.(historyRootRef.current, runSessionId, {
            oneShot: true,
          });
        } catch (error) {
          console.error("Failed to clear one-shot transcript:", error);
        }
        const wiped = emptyLiveState();
        sessionLiveRef.current.set(runSessionRef.current, wiped);
        if (isViewingRunSession()) {
          applyLiveStateToUi(wiped, runSessionId, false);
        }
        clearMessageQueue(runSessionId);
      }
    }

    const userMsg: ChatMessage = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: "user",
      content: effectiveContent,
      timestamp: Date.now(),
      images: sendImages,
    };

    if (isViewingRunSession()) {
      const nextMessages = [...messagesRef.current, userMsg];
      messagesRef.current = nextMessages;
      setMessages(nextMessages);
    } else {
      // Background/queued turn for a non-visible session: keep user turn in live cache.
      const prev = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
      sessionLiveRef.current.set(runSessionRef.current, {
        ...prev,
        messages: [...prev.messages, userMsg],
      });
    }

    const modelIdAtSend = selectedModelIdRef.current;
    if (!modelIdAtSend) {
      if (isViewingRunSession()) {
        setMessages((prev) => {
          const next = [
            ...prev,
            {
              id: `${Date.now()}-no-model`,
              role: "assistant" as const,
              content: labels.selectModel,
              timestamp: Date.now(),
            },
          ];
          messagesRef.current = next;
          return next;
        });
      }
      return;
    }

    if (runningBySessionRef.current[runSessionId]) {
      enqueueMessage(content, runSessionId, sendImages);
      return;
    }

    markSessionRunning(runSessionId, true);
    /** Fallback clock when the backend does not report turn stats. */
    const turnStartedAt = Date.now();
    // Ensure progress events for this session are accepted + buffered even if user switches away.
    if (!sessionLiveRef.current.has(runSessionId)) {
      sessionLiveRef.current.set(runSessionRef.current, {
        ...emptyLiveState(),
        messages: isViewingRunSession() ? messagesRef.current : [userMsg],
      });
    }
    // Keep unfinished agent todos across fail/abort/retry — except one-shot fresh turns.
    const liveBeforeTurn = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
    const keptTodos = oneShotEnabled
      ? []
      : (liveBeforeTurn.agentTodos || []).filter((todo) => todo && todo.status !== "completed");
    const todos: TodoItem[] = [...keptTodos];

    if (isViewingRunSession()) {
      setToolActivity([]);
      toolActivityRef.current = [];
      setVisionImages([]);
      clearAssistantDrafts();
      setRetryInfo(null);
      setAgentTodos(todos);
      // Reset the scout card for THIS run before any progress event lands, so a
      // stale list from the previous turn can never leak into the new scan.
      setActiveSkillScoutView(scoutEnabled ? { phase: "start" } : null);
      setActiveMemoryDigView(memoryDigOn ? { phase: "start", last: "получает контекст чата" } : null);
      sessionLiveRef.current.set(runSessionRef.current, {
        ...(sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState()),
        messages: messagesRef.current,
        toolActivity: [],
        visionImages: [],
        assistantDrafts: [],
        liveTimeline: [],
        thinkingDraft: null,
        finalReasoning: null,
        agentTodos: todos,
        retryInfo: null,
        agentStatusLabel: null,
        thinkingTokens: 0,
        compacting: false,
        skillScout: scoutEnabled ? { phase: "start" } : null,
        memoryDig: memoryDigOn ? { phase: "start", last: "получает контекст чата" } : null,
      });
      const startVer = bumpLiveVersion(runSessionRef.current);
      liveStateVersionRef.current = startVer;
      setLiveStateVersion(startVer);
    } else {
      const prev = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
      sessionLiveRef.current.set(runSessionRef.current, {
        ...prev,
        toolActivity: [],
        visionImages: [],
        assistantDrafts: [],
        liveTimeline: [],
        thinkingDraft: null,
        finalReasoning: null,
        // Preserve unfinished todos when user is viewing another session mid-run.
        agentTodos: todos,
        retryInfo: null,
        agentStatusLabel: null,
        thinkingTokens: 0,
        compacting: false,
        skillScout: scoutEnabled ? { phase: "start" } : null,
        memoryDig: memoryDigOn ? { phase: "start", last: "получает контекст чата" } : null,
      });
      bumpLiveVersion(runSessionRef.current);
    }

    let completedSuccessfully = false;
    // The backend found this session's run still alive and took the message as an
    // answer / mid-turn input: the chat is running again, not finished.
    let attachedToRun = false;
    try {
      // ComposeVC — no local pre-processing; the agent pipeline runs in the main process.
      // Rebuild tool calls/results from toolSteps so send/merge never drops tool history
      // that only exists in the UI projection after rehydrate.
      const requestMessages = options?.isolated
        ? [
            {
              role: "user" as const,
              content: buildUserRequestContent(effectiveContent, sendImages),
              images: sendImages,
            },
          ]
        : isViewingRunSession()
        ? toRequestMessages(messagesRef.current)
        : [
            {
              role: "user" as const,
              content: buildUserRequestContent(effectiveContent, sendImages),
              images: sendImages,
            },
          ];

    const requestAgentMode: MainAgentMode = "lopster";

    // Skills lever: the flag alone. The backend runs the background skill scout
    // (whole library, chunked) and the agent waits for its selection.
    const skillScoutPayload = scoutEnabled ? { enabled: true } : { enabled: false };

    const extraFields = getExtraFieldsRef.current ? getExtraFieldsRef.current() : {};
    const response = await window.lopster?.sendChatRequest({
      modelId: modelIdAtSend,
      messages: requestMessages,
      rootPath,
      sessionRoot: historyRootRef.current,
      projectName,
      sessionId: runSessionId.startsWith("pending-") ? null : runSessionId,
      agentMode: requestAgentMode,
      reasoningEffort: reasoningEffortRef.current,
      // Project instructions isolated to this panel replace the shared file for this run.
      panelId: slotId,
      // Rehydrate unfinished agent tasks into the tool so fail/abort does not lose them.
      seedTodos: keptTodos,
      ...(skillScoutPayload ? { skillScout: skillScoutPayload } : {}),
      // Memory lever: the backend digs the global memory for the configured minutes first.
      memoryDig: { enabled: memoryDigOn, minutes: memoryMinutesRef.current },
      compaction: { enabled: compactLeverRef.current, tokens: compactTokensRef.current },
      ...extraFields,
    });
    onAfterSendRef.current?.();
      if (response?.attached) {
        attachedToRun = true;
        return;
      }
      const responseMeta = response as
        | { contextLimit?: unknown; model?: { contextLimit?: unknown } }
        | undefined;
      const resolvedLimit = Number(responseMeta?.contextLimit ?? responseMeta?.model?.contextLimit);
      if (Number.isFinite(resolvedLimit) && resolvedLimit > 0) setResolvedContextLimit(resolvedLimit);

      if (response?.sessionId) {
          const resolvedId = String(response.sessionId);
          const viewingBefore = isViewingRunSession();
          if (pendingRunRef.current) adoptPendingRun(resolvedId);
          if (resolvedId !== runSessionRef.current) {
            // Backend resolved/rotated the session: move buffered live UI to the new id
            // and (if the user is still watching this chat) bind the UI to it so the
            // final answer lands in the visible column instead of an orphaned cache key.
            const tempLive = sessionLiveRef.current.get(runSessionRef.current);
            if (tempLive && !sessionLiveRef.current.has(resolvedId)) {
              sessionLiveRef.current.delete(runSessionRef.current);
              sessionLiveRef.current.set(resolvedId, tempLive);
            }
            if (
              viewingBefore ||
              activeSessionIdRef.current === runSessionRef.current ||
              activeSessionIdRef.current === null
            ) {
              activeSessionIdRef.current = resolvedId;
              setActiveSessionId(resolvedId);
              persist(rootPath, resolvedId);
            }
            runSessionRef.current = resolvedId;
          }
        }

        const buildCompletionBubbles = (
          sourceTools: AgentToolProgress[],
          sourceTimeline: LiveTimelineItem[],
          finalTextRaw: string,
          finalImages?: ChatImageAttachment[],
          finalReasoning?: string | null
        ): ChatMessage[] => {
          const stamp = Date.now();
          const reasoningText = (finalReasoning || "").trim();

          // Keep latest state per toolCallId (tool_end merges over tool_start).
          // Mid-turn status / narration events are never materialised as chat bubbles.
          const toolsById = new Map<string, AgentToolProgress>();
          const toolsWithoutId: AgentToolProgress[] = [];
          for (const step of sourceTools || []) {
            if (!step) continue;
            if (
              step.type === "assistant_text" ||
              step.type === "todo_update" ||
              step.type === "context_usage" ||
              step.type === "retry" ||
              step.type === "compact_start" ||
              step.type === "compact_end" ||
              step.type === "auto_continue" ||
              step.type === "status" ||
              step.type === "subagent_status"
            ) {
              continue;
            }
            if (step.toolCallId) toolsById.set(step.toolCallId, step);
            else if (step.name) toolsWithoutId.push(step);
          }

          // One ordered tool list for the whole turn (timeline order, then leftovers).
          const orderedTools: AgentToolProgress[] = [];
          const seenIds = new Set<string>();
          for (const item of sourceTimeline || []) {
            if (item.kind !== "tool") continue;
            const step = toolsById.get(item.toolCallId);
            if (!step || seenIds.has(item.toolCallId)) continue;
            seenIds.add(item.toolCallId);
            orderedTools.push(step);
          }
          for (const [id, step] of toolsById) {
            if (seenIds.has(id)) continue;
            seenIds.add(id);
            orderedTools.push(step);
          }
          orderedTools.push(...toolsWithoutId);

          // Snapshot so later clear of toolActivityRef cannot mutate history.
          const snapshotTools = (steps: AgentToolProgress[]) =>
            steps.map((step) => ({
              ...step,
              children: step.children ? [...step.children] : step.children,
            }));

          // Target shape after a turn ends:
          //   1) single "Used N tools" card (all tool results for the turn)
          //   2) single final assistant answer
          // Intermediate live narration ("Нашёл…", "Продолжаю…") is NOT kept as messages.
          const bubbles: ChatMessage[] = [];
          if (orderedTools.length > 0) {
            const seenVision = new Set<string>();
            const completionVisionImages: ChatImageAttachment[] = [];
            for (const step of orderedTools) {
              for (const image of step.visionFallback || []) {
                if (!image.url || seenVision.has(image.url)) continue;
                seenVision.add(image.url);
                completionVisionImages.push({
                  id: `vision-${completionVisionImages.length}-${image.url.slice(-24)}`,
                  url: image.url,
                  dataUrl: image.url,
                  mimeType: image.mimeType,
                  name: image.name,
                });
              }
            }
            bubbles.push({
              id: `${stamp}-tools`,
              role: "assistant",
              content: "",
              timestamp: stamp,
              toolSteps: snapshotTools(orderedTools),
              images: completionVisionImages.length ? completionVisionImages.slice(-12) : undefined,
            });
          }

          const finalText = (finalTextRaw || "").trim();
          const imgs = finalImages?.length ? finalImages : undefined;
          if (finalText || imgs?.length) {
            bubbles.push({
              id: `${stamp}-final`,
              role: "assistant",
              content: finalText,
              timestamp: stamp,
              images: imgs,
              reasoningContent: reasoningText || undefined,
            });
          } else if (bubbles.length === 0) {
            bubbles.push({
              id: `${stamp}-empty`,
              role: "assistant",
              content: finalTextRaw || "",
              timestamp: stamp,
              reasoningContent: reasoningText || undefined,
            });
          }

          return bubbles;
        };

        /** Pin the end-of-answer summary onto the last bubble of the turn. */
        const withTurnStats = (bubbles: ChatMessage[]): ChatMessage[] => {
          if (!bubbles.length) return bubbles;
          const loop = response?.stats;
          const usage = response?.usage;
          const stats: TurnStats = response?.runStats || {
            totalMs: loop?.totalMs ?? Date.now() - turnStartedAt,
            firstTokenMs: loop?.firstTokenMs ?? null,
            generationMs: loop?.generationMs ?? 0,
            modelMs: loop?.modelMs ?? 0,
            modelCalls: loop?.modelCalls ?? 0,
            toolMs: loop?.toolMs ?? 0,
            toolCalls: loop?.toolCalls ?? 0,
            promptTokens: usage?.promptTokens,
            completionTokens: usage?.completionTokens,
            estimated: usage?.estimated === true,
            contextTokens: typeof response?.contextTokens === "number" ? response.contextTokens : undefined,
            contextLimit: typeof response?.contextLimit === "number" ? response.contextLimit : undefined,
            modelName: response?.model?.name || undefined,
            finishedAt: Date.now(),
          };
          const last = bubbles.length - 1;
          return bubbles.map((bubble, index) => (index === last ? { ...bubble, runStats: stats } : bubble));
        };

        if (isViewingRunSession()) {
          // Prefer provider/session count from the completed turn; never drop to null.
          const liveBefore = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
          const endTokens =
            typeof response?.contextTokens === "number" && response.contextTokens > 0
              ? response.contextTokens
              : typeof liveBefore.contextTokens === "number" && liveBefore.contextTokens > 0
                ? liveBefore.contextTokens
                : null;
          if (typeof endTokens === "number" && endTokens > 0) {
            setContextTokens(endTokens);
          }
          if (response?.compactedMessages && response.compactionInfo) {
            applyCompactedMessages(response.compactedMessages, response.compactionInfo);
          }

          // Snapshot live tools/timeline BEFORE clearing — prefer the authoritative live cache
          // so buffered IPC events not yet flushed to refs are never dropped at turn end.
          const toolsSnap = liveBefore.toolActivity.length > 0 ? liveBefore.toolActivity : toolActivityRef.current;
          const timelineSnap = liveBefore.liveTimeline.length > 0 ? liveBefore.liveTimeline : liveTimelineRef.current;
          const responseImages = Array.isArray((response as { images?: ChatImageAttachment[] })?.images)
            ? (response as { images?: ChatImageAttachment[] }).images
            : undefined;
          const bubbles = withTurnStats(buildCompletionBubbles(
            toolsSnap,
            timelineSnap,
            response?.text || "",
            responseImages,
            response?.reasoning || liveBefore.finalReasoning || liveBefore.thinkingDraft || thinkingDraftRef.current
          ));
          // Commit the authoritative transcript + cache synchronously before asking
          // React to paint it. Previously the cache was updated inside the setState
          // updater; a queued progress flush could run first, read the stale cache and
          // overwrite the just-finished answer. The answer then only reappeared after
          // the next turn reloaded the saved transcript from disk.
          const nextMessages = [...messagesRef.current, ...bubbles];
          messagesRef.current = nextMessages;
          const live = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
          sessionLiveRef.current.set(runSessionRef.current, {
            ...live,
            messages: nextMessages,
            toolActivity: [],
            assistantDrafts: [],
            liveTimeline: [],
            thinkingDraft: null,
            finalReasoning: null,
            contextTokens:
              typeof endTokens === "number" && endTokens > 0
                ? endTokens
                : live.contextTokens,
            compacting: false,
            agentStatusLabel: null,
            retryInfo: null,
          });
          const endVer = bumpLiveVersion(runSessionRef.current);
          liveStateVersionRef.current = endVer;
          setLiveStateVersion(endVer);
          setMessages(nextMessages);
          clearAssistantDrafts();
          setToolActivity([]);
          toolActivityRef.current = [];
          setRetryInfo(null);
          setAgentStatusLabel(null);
          // Always clear compact spinner on successful turn end.
          setCompacting(false);
        } else {
          // User switched away: commit completion into the session live cache (not the active UI).
          const live = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
          const responseImages = Array.isArray((response as { images?: ChatImageAttachment[] })?.images)
            ? (response as { images?: ChatImageAttachment[] }).images
            : undefined;
          const bubbles = withTurnStats(buildCompletionBubbles(
            live.toolActivity,
            live.liveTimeline,
            response?.text || "",
            responseImages,
            response?.reasoning || live.finalReasoning || live.thinkingDraft
          ));
          const nextMessages = [...live.messages, ...bubbles];
          const tokens =
            typeof response?.contextTokens === "number" && response.contextTokens > 0
              ? response.contextTokens
              : live.contextTokens;
          // Keep last agentTodos snapshot — do not wipe on completion of a background session.
          sessionLiveRef.current.set(runSessionRef.current, {
            ...emptyLiveState(),
            messages: nextMessages,
            contextTokens: tokens,
            agentTodos: live.agentTodos || [],
            compacting: false,
          });
          bumpLiveVersion(runSessionRef.current);
        }
        // Clear running AFTER messages are staged — proxy may already be done; do not await list refresh.
      markSessionRunning(runSessionId, false);
      if (runSessionRef.current !== runSessionId) markSessionRunning(runSessionRef.current, false);
      completedSuccessfully = true;
      reportDesk(response?.text || "");
      void refreshSessions(historyRootRef.current);
    } catch (error) {
      markSessionRunning(runSessionId, false);
      if (runSessionRef.current !== runSessionId) markSessionRunning(runSessionRef.current, false);
      reportDesk(error instanceof Error ? error.message : "failed");
      if (isViewingRunSession()) {
        setRetryInfo(null);
        setAgentStatusLabel(null);
        // Error path must clear compact spinner even if compact_end never arrived.
        setCompacting(false);
        const liveErr = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
        const errTools = liveErr.toolActivity.length > 0 ? liveErr.toolActivity : toolActivityRef.current;
        const errMsg: ChatMessage = {
          id: `${Date.now()}-error`,
          role: "assistant" as const,
          content: error instanceof Error ? error.message : labels.aiRequestFailed || "AI request failed",
          timestamp: Date.now(),
          toolSteps: errTools.length > 0 ? errTools : undefined,
        };
        const nextMessages = [...messagesRef.current, errMsg];
        messagesRef.current = nextMessages;
        sessionLiveRef.current.set(runSessionRef.current, {
          ...liveErr,
          messages: nextMessages,
          toolActivity: [],
          assistantDrafts: [],
          liveTimeline: [],
          thinkingDraft: null,
          finalReasoning: null,
          compacting: false,
          agentStatusLabel: null,
          retryInfo: null,
        });
        const errVer = bumpLiveVersion(runSessionRef.current);
        liveStateVersionRef.current = errVer;
        setLiveStateVersion(errVer);
        setMessages(nextMessages);
        clearAssistantDrafts();
        setToolActivity([]);
        toolActivityRef.current = [];
        // agentTodos stay as last todo_update snapshot (UI + live cache via effect) — never wipe on fail.
      } else {
        const live = sessionLiveRef.current.get(runSessionRef.current) || emptyLiveState();
        const errMsg: ChatMessage = {
          id: `${Date.now()}-error`,
          role: "assistant",
          content: error instanceof Error ? error.message : labels.aiRequestFailed || "AI request failed",
          timestamp: Date.now(),
          toolSteps: live.toolActivity.length > 0 ? live.toolActivity : undefined,
        };
        // Preserve agentTodos after failed background turn.
        sessionLiveRef.current.set(runSessionRef.current, {
          ...emptyLiveState(),
          messages: [...live.messages, errMsg],
          contextTokens: live.contextTokens,
          agentTodos: live.agentTodos || [],
          compacting: false,
        });
        bumpLiveVersion(runSessionRef.current);
      }
    } finally {
      // Safety net if an early return skipped the explicit clear.
      pendingRunRef.current = null;
      const finalSid = runSessionRef.current;
      if (attachedToRun) {
        if (finalSid !== runSessionId) markSessionRunning(runSessionId, false);
        markSessionRunning(finalSid, true);
      } else {
        markSessionRunning(runSessionId, false);
        if (finalSid !== runSessionId) markSessionRunning(finalSid, false);
        if (isViewingRunSession()) {
          setRetryInfo(null);
          setAgentStatusLabel(null);
          // Always drop compact spinner on turn end (success, fail, abort).
          setCompacting(false);
          const live = sessionLiveRef.current.get(finalSid);
          if (live) {
            sessionLiveRef.current.set(finalSid, {
              ...live,
              compacting: false,
              retryInfo: null,
              agentStatusLabel: null,
            });
            const finVer = bumpLiveVersion(finalSid);
            liveStateVersionRef.current = finVer;
            setLiveStateVersion(finVer);
          }
        } else {
          const live = sessionLiveRef.current.get(finalSid);
          if (live) {
            sessionLiveRef.current.set(finalSid, {
              ...live,
              retryInfo: null,
              agentStatusLabel: null,
              compacting: false,
            });
            bumpLiveVersion(finalSid);
          }
        }
        if (completedSuccessfully && providerConfig.aiRuntime?.agentCompletionNotifications !== false) {
          const slotLabel = (labels.slotN || "Slot {n}").replace("{n}", String(index + 1));
          const finishedName = projectName || slotLabel;
          void window.lopster?.notifyAgentComplete({
            body: (labels.agentFinished || "{name}: agent finished").replace("{name}", finishedName),
            force: document.visibilityState !== "visible",
            theme: document.documentElement.getAttribute("data-theme") || "mono",
          });
        }
        drainMessageQueue(finalSid);
      }
    }
  };
  // Bound after every render so the confirm handlers always call the live executor.
  executeSendRef.current = executeSendMessage;

  const handleStopGeneration = () => {
    // Stop must reach the run even when the visible chat id lags behind the id the
    // backend registered (new chat / pending-… run / id adopted mid-turn). Abort
    // every run of THIS panel: active + pending + anything marked running here.
    const candidates = new Set<string>();
    if (activeSessionIdRef.current) candidates.add(activeSessionIdRef.current);
    if (pendingRunRef.current) candidates.add(pendingRunRef.current);
    for (const id of Object.keys(runningBySessionRef.current)) candidates.add(id);

    if (!candidates.size) {
      // No id known at all — let main stop everything (legacy global stop).
      void window.lopster?.stopGeneration(null).catch(() => {
        /* best-effort */
      });
      return;
    }

    for (const sid of candidates) {
      markSessionRunning(sid, false);
      void window.lopster?.stopGeneration(sid).catch(() => {
        /* best-effort */
      });
    }

    // The pre-turn memory dig / skill scout are live cards, not transcript: hide
    // them on Stop immediately. The backend aborts on the same signal.
    const active = activeSessionIdRef.current;
    if (active) {
      const live = sessionLiveRef.current.get(active);
      if (live) {
        sessionLiveRef.current.set(active, { ...live, memoryDig: null, skillScout: null });
      }
    }
    setActiveMemoryDigView(null);
    setActiveSkillScoutView(null);
  };

  /** Hide the scout card without touching the transcript (it is live UI only). */
  const handleDismissSkillScout = () => {
    const sid = activeSessionIdRef.current;
    if (sid) {
      const live = sessionLiveRef.current.get(sid);
      if (live) sessionLiveRef.current.set(sid, { ...live, skillScout: null });
    }
    setActiveSkillScoutView(null);
  };

  /** Hide the memory card (live UI only; the briefing stays in global-memory/digests). */
  const handleDismissMemoryDig = () => {
    const sid = activeSessionIdRef.current;
    if (sid) {
      const live = sessionLiveRef.current.get(sid);
      if (live) sessionLiveRef.current.set(sid, { ...live, memoryDig: null });
    }
    setActiveMemoryDigView(null);
  };

  const slotLabel = String(index + 1).padStart(2, "0");
  const displayModels = providerConfig.models.map((item) =>
    item.id === selectedModelId && resolvedContextLimit
      ? { ...item, contextLimit: resolvedContextLimit }
      : item
  );

  return (
    <section
      className="multi-slot h-full min-w-0 flex-1 flex flex-col overflow-hidden"
      aria-label={`Chat terminal ${slotLabel}`}
    >
      {!hideHeader && (
      <header className="multi-slot-header">
        <span className="multi-slot-index" aria-label={`Terminal ${slotLabel}`}>T{slotLabel}</span>
        {folderLocked ? null : (
          <button
            type="button"
            onClick={() => void handleOpenFolder()}
            title={rootPath || labels.selectWorkspaceFolder || "Select workspace folder"}
            className="multi-slot-folder"
          >
            {rootPath ? (
              <span className="truncate block" title={rootPath}>
                {projectName}
              </span>
            ) : (
              <span className="text-ink-500">{labels.selectFolder || "Select folder…"}</span>
            )}
          </button>
        )}
      </header>
      )}
      <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
        <ChatPanel
          studioVariant={studioVariant}
          composerTopSlot={composerTopSlot}
          composerBottomSlot={
            folderLocked || studioVariant ? undefined : (
              <button
                type="button"
                onClick={() => void handleOpenFolder()}
                title={rootPath || labels.selectWorkspaceFolder || "Select workspace folder"}
                className={`chat-foot-folder${rootPath ? " has-folder" : ""}`}
              >
                <FolderOpen className="chat-foot-folder-icon" aria-hidden />
                <span className="chat-foot-folder-label">
                  {rootPath ? projectName : labels.selectFolder || "Select folder"}
                </span>
                <ChevronDown className="chat-foot-folder-caret" aria-hidden />
              </button>
            )
          }
          fill
          slotIndex={index}
          panelId={slotId}
          messages={messages}
          thinking={thinking}
          toolActivity={toolActivity}
          liveVisionImages={visionImages}
          assistantDrafts={assistantDrafts}
          liveTimeline={liveTimeline}
          thinkingDraft={thinking ? thinkingDraft : null}
          messageQueue={messageQueue}
          onRemoveQueuedMessage={removeQueuedMessage}
          onEditQueuedMessage={editQueuedMessage}
          onClearMessageQueue={clearMessageQueue}
          onInjectQueuedMessage={thinking ? (id) => void injectQueuedMessage(id) : undefined}
          statusLabel={
            agentStatusLabel ||
            (retryInfo ? `${labels.retrying} ${retryInfo.attempt}/${retryInfo.maxRetries}…` : undefined)
          }
          usedTokens={estimatedTokens}
           contextLimit={resolvedContextLimit || 500000}
          compacting={compacting}
          compactionBanner={compactionBanner}
          compactNotice={compactNotice}
          skillScout={activeSkillScoutView}
          onDismissSkillScout={handleDismissSkillScout}
          memoryDig={activeMemoryDigView}
          onDismissMemoryDig={handleDismissMemoryDig}
          memoryLeverEnabled={memoryLever}
          onToggleMemoryLever={toggleMemoryLever}
          memoryDigMinutes={memoryMinutes}
          onChangeMemoryDigMinutes={changeMemoryMinutes}
          compactLeverEnabled={compactLever}
          onToggleCompactLever={toggleCompactLever}
          compactTokens={compactTokens}
          onChangeCompactTokens={changeCompactTokens}
          confirmOnMemory={confirmOnMemory}
          onToggleConfirmOnMemory={toggleConfirmOnMemory}
          pendingSendMemory={memoryLever && pendingSend ? { minutes: memoryMinutes } : null}
          onSendPendingWithMemory={sendPendingWithMemory}
          onSendPendingWithoutMemory={sendPendingWithoutMemory}
          onDiscardPendingSend={pendingSend ? discardPendingSend : undefined}
          skillScoutEnabled={skillsScout}
          onToggleSkillScout={onToggleSkillsScout}
          onCompact={handleCompact}
          sessions={sessions}
          activeSessionId={activeSessionId}
          runningSessionIds={runningBySession}
          onNewChat={handleNewChat}
          onCopySession={handleCopySession}
          onPasteSession={handlePasteSession}
          onDeleteSession={handleDeleteSession}
          oneShotEnabled={activeOneShot}
          onToggleOneShot={() => {
            void handleToggleOneShot();
          }}
          onRefreshSessions={() => {
            void refreshSessions(historyRootRef.current);
          }}
          autoInsertEnabled={sessionAutoInsert.enabled}
          autoInsertMessages={sessionAutoInsert.messages}
          autoInsertMessageEnabled={sessionAutoInsert.messageEnabled}
          onToggleAutoInsert={handleToggleAutoInsert}
          onToggleAutoInsertMessage={handleToggleAutoInsertMessage}
          onAddAutoInsertMessage={handleAddAutoInsertMessage}
          onRemoveAutoInsertMessage={handleRemoveAutoInsertMessage}
          agentTodos={agentTodos}
          rootPath={rootPath}
          sessionRoot={initialSessionRoot}
          onSelectSession={handleSelectSession}
          providers={providerConfig.providers}
           models={displayModels}
          selectedModelId={selectedModelId || undefined}
          inlineHint={{
            enabled: providerConfig.aiRuntime?.inlineHintEnabled === true,
            modelId: providerConfig.aiRuntime?.inlineHintModelId || "",
          }}
          onSelectModel={handleSelectModel}
          reasoningEffort={reasoningEffort}
          onSelectReasoningEffort={handleSelectReasoningEffort}
          onSend={handleSendMessage}
          onStop={handleStopGeneration}
          emptyLogo={emptyLogo}
          labels={labels}
        />
      </div>
    </section>
  );
};
export { MultiChatSlot };
