import React, { useCallback, useEffect, useRef, useState } from "react";
import TitleBar from "./titlebar/TitleBar";
import SideDock from "../features/coding/SideDock";
import {
  closeAppSettings,
  LANGUAGE_EVENT,
  openAppSettings,
  PROVIDER_CONFIG_EVENT,
  toggleAppSettings,
} from "../features/settings/AppSettings";
import ProvidersModal from "../features/proxy/ProvidersModal";
import SearchOverlay from "../features/coding/SearchOverlay";
import PromptCopyModal from "../features/prompts/PromptCopyModal";
import RunnerWorkspace from "../features/runner/RunnerWorkspace";
import RunnerSendModal from "../features/runner/RunnerSendModal";
import McpModal from "../features/mcp/McpModal";
import WebEngineWorkspace from "../features/web-engine/WebEngineWorkspace";
import { IdeTooltip } from "../shared/IdeTooltip";
import { DEFAULT_TAB_ID, isTabId, type TabId } from "./titlebar/tabs";
import ModuleHost from "../core/react/ModuleHost";
import PromptsModal from "../features/prompts/PromptsModal";
import MultiIdeWorkspace, {
  loadMultiIdeSlots,
  saveMultiIdeSlots,
  MultiIdeSlotState,
} from "../features/coding/workspace/MultiIdeWorkspace";
import {
  AppLanguage,
  applyLanguage,
  getStoredLanguage,
  translations,
} from "./i18n";
import { ProjectSearchResult, ProviderConfig } from "../types";
import { dispatchInsertChatInput, loadMouseSnippets, textForMouseButton } from "../utils/mouseSnippets";
import type { Panel } from "./Panel";


const App: React.FC = () => {
  const [rootPath, setRootPath] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string>(() => translations[getStoredLanguage()].noFolderOpened);
  const [providerConfig, setProviderConfig] = useState<ProviderConfig>({
    providers: [],
    models: [],
  });
  /** userData/ui-state.json готов принимать записи (после инициализации из main). */
  const uiStateReady = useRef(false);
  const [providersOpen, setProvidersOpen] = useState(false);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [activePanel, setActivePanel] = useState<Panel>(() => {
    try {
      const saved = window.localStorage.getItem("lopster-active-panel");
      if (saved === "files") return "multiide";
      // Prompts is an overlay window now, never a workspace panel.
      if (saved === "prompts") return DEFAULT_TAB_ID;
      // Kernel has no UI tab any more — it only runs in the background.
      if (saved === "kernel") return DEFAULT_TAB_ID;
      if (isTabId(saved)) return saved;
    } catch {
      /* ignore */
    }
    return DEFAULT_TAB_ID;
  });
  /** Prompts library overlay (quick bar). Mounted on first open and then kept
   *  alive while closed, so an unsaved draft survives close/reopen. */
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [multiIdeSlots, setMultiIdeSlots] = useState<MultiIdeSlotState[]>(() => loadMultiIdeSlots());
  const [multiIdeMounted, setMultiIdeMounted] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  /** Dev Inspector («мышка» в верхней панели) — выбор элемента интерфейса. */
  /** P2P monitor mounts on first open and stays mounted: it keeps its live
   *  subscription and the main process keeps feeding new deals while hidden. */
  const [promptCopyOpen, setPromptCopyOpen] = useState(false);
  const [runnerSendOpen, setRunnerSendOpen] = useState(false);
  const [runnerSendTarget, setRunnerSendTarget] = useState<string | null>(null);
  const [appLanguage, setAppLanguage] = useState<AppLanguage>(() => getStoredLanguage());
  /** Which chat/project the Web Engine tab is showing right now. */
  const [webEngineTarget, setWebEngineTarget] = useState<{
    chatKey: string;
    fallbackChatKey: string;
    rootPath: string | null;
    projectName: string;
  }>({ chatKey: "default", fallbackChatKey: "default", rootPath: null, projectName: "" });
  /** Keep the Web Engine mounted once opened, like MultiIDE/Terminal — the page
   *  and console stay alive when the user switches to another tab. */
  const [webEngineMounted, setWebEngineMounted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("lopster-active-panel") === "webengine";
    } catch {
      return false;
    }
  });
  const t = translations[appLanguage];

  useEffect(() => {
    applyLanguage(appLanguage);
  }, [appLanguage]);

  useEffect(() => {
    try {
      window.localStorage.setItem("lopster-active-panel", activePanel);
    } catch {
      /* ignore */
    }
    // Основное хранилище активной вкладки — userData/ui-state.json (главный процесс).
    if (uiStateReady.current) {
      window.lopster?.profileSetUiState?.({ activeTabId: activePanel }).catch(() => {
        /* старая версия main без профиля — остаёмся на localStorage */
      });
    }
  }, [activePanel]);

  // Активная вкладка из userData: миграция localStorage выполняет main один раз.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const legacy = window.localStorage.getItem("lopster-active-panel");
        const state = await window.lopster?.profileInitUiState?.({ legacyActivePanel: legacy });
        if (!alive) return;
        uiStateReady.current = true;
        if (
          state?.ok &&
          isTabId(state.activeTabId) &&
          // Prompts lived in the panel list before it became an overlay.
          state.activeTabId !== "prompts" &&
          state.activeTabId !== "kernel" &&
          state.activeTabId !== activePanel
        ) {
          setActivePanel(state.activeTabId);
        }
      } catch {
        /* профиль недоступен — работаем на localStorage */
        uiStateReady.current = true;
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    saveMultiIdeSlots(multiIdeSlots);
  }, [multiIdeSlots]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    const openSend = window.lopster?.onRunnerOpenSendModal?.(() => {
      setRunnerSendTarget(null);
      setRunnerSendOpen(true);
    });
    return () => openSend?.();
  }, []);

  useEffect(() => {
    window.lopster?.readProviderConfig().then(setProviderConfig);

    const savedPath = window.localStorage.getItem("lopster-last-folder");
    if (savedPath) {
      window.lopster?.readFolder(savedPath).then((root) => {
        if (root) {
          setRootPath(root.path);
          setProjectName(root.name);
        }
      });
    }
  }, []);

  useEffect(() => {
    void window.lopster?.updateIdeRuntimeContext({ rootPath, projectName });
  }, [rootPath, projectName]);

  useEffect(() => {
    const removeSoundListener = window.lopster?.onPlayAgentCompleteSound((soundUrl) => {
      const audio = new Audio(soundUrl);
      audio.volume = 0.5;
      void audio.play().catch(() => undefined);
    });
    return () => removeSoundListener?.();
  }, []);

  const providerSaveSeq = useRef(0);
  const saveProviderConfig = async (nextConfig: ProviderConfig) => {
    const seq = ++providerSaveSeq.current;
    setProviderConfig(nextConfig);
    const saved = (await window.lopster?.writeProviderConfig(nextConfig)) as
      | ProviderConfig
      | undefined;
    const merged = (saved && typeof saved === "object" ? saved : nextConfig) as ProviderConfig;
    // Saves fire per keystroke; only the newest result may land in state.
    if (seq === providerSaveSeq.current) setProviderConfig(merged);
    return merged;
  };

  const handleSearchOpen = async (result: ProjectSearchResult) => {
    // No code editor in MultiIDE shell — close search after pick.
    setSearchOpen(false);
    void result;
  };

  /** «История»: выбрать папку проекта тем же нативным диалогом, что и в других воркспейсах. */
  const handlePickProjectFolder = useCallback(async () => {
    try {
      const root = await window.lopster?.openFolder?.();
      if (!root?.path) return;
      setRootPath(root.path);
      setProjectName(root.name || root.path);
      window.localStorage.setItem("lopster-last-folder", root.path);
    } catch {
      /* диалог закрыт */
    }
  }, []);

  const handlePanelSelect = (panel: Panel) => {
    // Prompts is an overlay window, not a workspace panel: any other navigation
    // closes it (the window would otherwise hide the panel you just picked), and
    // clicking Prompts again toggles it.
    if (panel === "prompts") {
      setPromptsOpen((open) => !open);
      return;
    }
    setPromptsOpen(false);
    if (panel === "settings") {
      openAppSettings();
      return;
    }
    if (panel === "multiide") {
      setMultiIdeMounted(true);
    }
    if (panel === "webengine") {
      setWebEngineMounted(true);
      // Direct tab click without an explicit chat context: fall back to the
      // current project folder so the localhost probe still has something to use.
      setWebEngineTarget((prev) => {
        if (prev.chatKey !== "default" || prev.rootPath) return prev;
        const key = rootPath ? `folder:${rootPath}` : "default";
        return { chatKey: key, fallbackChatKey: key, rootPath, projectName };
      });
    }
    setActivePanel(panel);
  };

  // Keep the latest handler reachable from the stable shell-hotkey subscription.
  const handlePanelSelectRef = useRef(handlePanelSelect);
  useEffect(() => {
    handlePanelSelectRef.current = handlePanelSelect;
  }, [handlePanelSelect]);

  // Workspace hotkeys arrive from the main process (Ctrl/Cmd+1…9, Ctrl+P search,
  // Ctrl+, settings, Ctrl+` terminal), so they fire even while the terminal or a
  // webview guest owns the keyboard.
  useEffect(() => {
    const unsubscribe = window.lopster?.onShellHotkey?.((payload) => {
      if (!payload) return;
      if (payload.type === "panel") {
        handlePanelSelectRef.current(payload.panel);
      } else if (payload.type === "toggle" && payload.target === "search") {
        setSearchOpen((open) => !open);
      } else if (payload.type === "toggle" && payload.target === "settings") {
        toggleAppSettings();
      } else if (payload.type === "toggle" && payload.target === "prompts") {
        setPromptCopyOpen((open) => !open);
      }
    });
    return () => unsubscribe?.();
  }, []);

  // ── История вкладок: боковые кнопки мыши листают её как браузер ───────────
  // Пока курсор/фокус в поле ввода чата, кнопки продолжают вставлять сниппеты
  // (Settings → Mouse snippets). В любом другом месте «назад»/«вперёд»
  // переключают вкладки по истории посещений.
  const navHistoryRef = useRef<Panel[]>([activePanel]);
  const navIndexRef = useRef(0);
  /** Вкладку, которую мы сами выставили из истории, не нужно пушить повторно. */
  const navExpectedRef = useRef<Panel | null>(null);

  useEffect(() => {
    if (navExpectedRef.current === activePanel) {
      navExpectedRef.current = null;
      return;
    }
    navExpectedRef.current = null;
    const stack = navHistoryRef.current;
    if (stack[navIndexRef.current] === activePanel) return;
    if (navIndexRef.current < stack.length - 1) {
      stack.splice(navIndexRef.current + 1);
    }
    stack.push(activePanel);
    if (stack.length > 60) stack.shift();
    navIndexRef.current = stack.length - 1;
  }, [activePanel]);

  const navigateHistory = useCallback((step: 1 | -1) => {
    const stack = navHistoryRef.current;
    const next = navIndexRef.current + step;
    if (next < 0 || next >= stack.length) return false;
    navIndexRef.current = next;
    const target = stack[next];
    navExpectedRef.current = target;
    // Открытая модалка/оверлей спрятали бы восстановленную вкладку.
    closeAppSettings();
    setMcpOpen(false);
    setPromptsOpen(false);
    setSearchOpen(false);
    handlePanelSelectRef.current(target);
    return true;
  }, []);

  // Mouse side buttons: typing in a composer keeps the snippet feature,
  // everywhere else they walk the tab history (and never trigger Chromium's
  // own back/forward navigation).
  useEffect(() => {
    // DOM button 3/4 is the Chromium mapping; some X11 drivers report 8/9.
    const sideStep = (button: number): 1 | -1 | 0 => {
      if (button === 3 || button === 8) return -1;
      if (button === 4 || button === 9) return 1;
      return 0;
    };
    const inComposer = (event: MouseEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === "TEXTAREA" || active.isContentEditable)) {
        return true;
      }
      const target = event.target as HTMLElement | null;
      return Boolean(target?.closest?.("textarea, [contenteditable='true']"));
    };
    const onMouseDown = (event: MouseEvent) => {
      const step = sideStep(event.button);
      if (!step) return;
      const config = loadMouseSnippets();
      const text = textForMouseButton(config, event.button);
      if (text && inComposer(event)) {
        event.preventDefault();
        event.stopPropagation();
        dispatchInsertChatInput(text, config.append);
        return;
      }
      // No snippet (or no composer at hand) → walk the tab history.
      event.preventDefault();
      event.stopPropagation();
      navigateHistory(step);
    };
    const blockNav = (event: MouseEvent) => {
      if (!sideStep(event.button)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("mouseup", blockNav, true);
    window.addEventListener("auxclick", blockNav, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("mouseup", blockNav, true);
      window.removeEventListener("auxclick", blockNav, true);
    };
  }, [navigateHistory]);

  // First MultiIDE slot folder (if any) drives shared shell project context.
  useEffect(() => {
    const firstPath = multiIdeSlots.find((s) => s.rootPath)?.rootPath || null;
    if (!firstPath) return;
    if (firstPath === rootPath) return;
    window.lopster?.readFolder(firstPath).then((root) => {
      if (!root) return;
      setRootPath(root.path);
      setProjectName(root.name);
      window.localStorage.setItem("lopster-last-folder", root.path);
    });
  }, [multiIdeSlots, rootPath]);

  // When the Web Engine was restored as the active tab (or opened without an
  // explicit chat), point its fallback context at the loaded project once known.
  useEffect(() => {
    setWebEngineTarget((prev) => {
      if (prev.chatKey !== "default" || prev.rootPath) return prev;
      const key = rootPath ? `folder:${rootPath}` : "default";
      return { chatKey: key, fallbackChatKey: key, rootPath, projectName };
    });
  }, [rootPath, projectName]);

  const chatPanelLabels = {
    chat: t.chat,
    askAnything: t.askAnything,
    skillMentionTitle: t.skillMentionTitle,
    skillMentionEmpty: t.skillMentionEmpty,
    skillMentionHint: t.skillMentionHint,
    noConversationYet: t.noConversationYet,
    askAnythingToStart: t.askAnythingToStart,
    send: t.send,
    stop: t.stop,
    thinking: t.thinking,
    selectModel: t.selectModel,
    noModelsConfigured: t.noModelsConfigured,
    searchModels: t.searchModels,
    noModelsFound: t.noModelsFound,
    contextUsage: t.contextUsage,
    compacting: t.compacting,
    clickToCompact: t.clickToCompact,
    compactedBanner: t.compactedBanner,
    newChat: t.newChat,
    workspaces: t.workspaces,
    newWorkspace: t.newWorkspace,
    workspace: t.workspace,
    workspaceWorking: t.workspaceWorking,
    workspaceDone: t.workspaceDone,
    deleteWorkspace: t.deleteWorkspace,
    oneShot: t.oneShot,
    oneShotOn: t.oneShotOn,
    oneShotOff: t.oneShotOff,
    chatHistory: t.chatHistory,
    noChatsYet: t.noChatsYet,
    searchChats: t.searchChats,
    usedTools: t.usedTools,
    tool: t.tool,
    toolsPlural: t.toolsPlural,
    queue: t.queue,
    queueClear: t.queueClear,
    queueWaiting: t.queueWaiting,
    queueEdit: t.queueEdit,
    queueSave: t.queueSave,
    queueCancel: t.queueCancel,
    queueCopy: t.queueCopy,
    tools: t.tools,
    autoInsert: t.autoInsert,
    autoInsertHint: t.autoInsertHint,
    autoInsertOn: t.autoInsertOn,
    autoInsertOff: t.autoInsertOff,
    autoInsertEmpty: t.autoInsertEmpty,
    autoInsertPlaceholder: t.autoInsertPlaceholder,
    autoInsertAdd: t.autoInsertAdd,
    autoInsertSearch: t.autoInsertSearch,
    noResults: t.noResults,    agentTodo: t.agentTodo,    agentTodoHint: t.agentTodoHint,
    agentTodoEmpty: t.agentTodoEmpty,
    instructions: t.instructions,
    instructionsHint: t.instructionsHint,
    instructionsGlobal: t.instructionsGlobal,
    instructionsProject: t.instructionsProject,
    instructionsGlobalHint: t.instructionsGlobalHint,
    instructionsProjectHint: t.instructionsProjectHint,
    instructionsProjectNoFolder: t.instructionsProjectNoFolder,
    instructionsPlaceholder: t.instructionsPlaceholder,
    instructionsSave: t.instructionsSave,
    instructionsSaved: t.instructionsSaved,
    instructionsPanel: t.instructionsPanel,
    instructionsPanelIsolation: t.instructionsPanelIsolation,
    instructionsPanelIsolationHint: t.instructionsPanelIsolationHint,
    instructionsPanelIsolationOn: t.instructionsPanelIsolationOn,
    instructionsPanelIsolated: t.instructionsPanelIsolated,
    retrying: t.retrying,
    retry: t.retry,
    nothingToCompact: t.nothingToCompact,
    compactFailed: t.compactFailed,
    more: t.more,
    moreCount: t.moreCount,
    scrollToBottom: t.scrollToBottom,
    collapse: t.collapse,
    collapseUnits: t.collapseUnits,
    allUnitsCount: t.allUnitsCount,
    msgsSavedTokens: t.msgsSavedTokens,
    justNow: t.justNow,
    minutesAgo: t.minutesAgo,
    hoursAgo: t.hoursAgo,
    daysAgo: t.daysAgo,
    selectWorkspaceFolder: t.selectWorkspaceFolder,
    selectFolder: t.selectFolder,
    aiRequestFailed: t.aiRequestFailed,
		    agentFinished: t.agentFinished,
		    slotN: t.slotN,
		  };  const handleLanguageChange = (lang: AppLanguage) => {
    setAppLanguage(lang);
    applyLanguage(lang);
    if (!rootPath) setProjectName(translations[lang].noFolderOpened);
  };

  // Settings live at the shell level now; mirror what they save into Coding.
  const languageChangeRef = useRef(handleLanguageChange);
  languageChangeRef.current = handleLanguageChange;
  useEffect(() => {
    const onConfig = (e: Event) => setProviderConfig((e as CustomEvent<ProviderConfig>).detail);
    const onLanguage = (e: Event) => languageChangeRef.current((e as CustomEvent<AppLanguage>).detail);
    window.addEventListener(PROVIDER_CONFIG_EVENT, onConfig);
    window.addEventListener(LANGUAGE_EVENT, onLanguage);
    return () => {
      window.removeEventListener(PROVIDER_CONFIG_EVENT, onConfig);
      window.removeEventListener(LANGUAGE_EVENT, onLanguage);
    };
  }, []);

  return (
    <div className="relative h-full w-full flex flex-col overflow-hidden" style={{ background: "var(--bg)" }}>
      <TitleBar
        subtitle={t.multiIdeSubtitle}
        active={activePanel}
        onSelect={handlePanelSelect}
        onOpenProviders={() => setProvidersOpen(true)}
        labels={{
          multiIde: t.multiIde,
          proxy: t.activityProxy,
          settings: t.activitySettings,
          providers: t.settingsRouting,
        }}
        onOpenMcp={() => setMcpOpen(true)}
        onTogglePrompts={() => setPromptsOpen((open) => !open)}
        mcpOpen={mcpOpen}
        promptsOpen={promptsOpen}
      />

      <div className="flex-1 flex flex-col overflow-hidden relative z-0">
        <div className="app-bg" aria-hidden />
        <div className="flex-1 flex min-w-0 overflow-hidden relative z-10">
          <SideDock
            active={activePanel}
            onSelect={handlePanelSelect}
            onOpenProviders={() => setProvidersOpen(true)}
            onOpenMcp={() => setMcpOpen(true)}
            onTogglePrompts={() => setPromptsOpen((open) => !open)}
            mcpOpen={mcpOpen}
            promptsOpen={promptsOpen}
            labels={{ multiIde: t.multiIde, settings: t.activitySettings, providers: t.settingsRouting }}
          />
          {multiIdeMounted && (
            <div
              className={
                activePanel === "multiide"
                  ? "flex-1 min-w-0 min-h-0 flex overflow-hidden"
                  : "hidden"
              }
            >
              <MultiIdeWorkspace
                providerConfig={providerConfig}
                labels={chatPanelLabels}
                slots={multiIdeSlots}
                onSlotsChange={setMultiIdeSlots}
                onOpenRunners={() => setActivePanel("runner")}
                onRequestFocus={() => setActivePanel("multiide")}
              />
            </div>
          )}

          <div
            className={
              activePanel === "webengine"
                ? "flex-1 min-w-0 min-h-0 flex overflow-hidden"
                : "hidden"
            }
          >
            {webEngineMounted && (
              <WebEngineWorkspace
                chatKey={webEngineTarget.chatKey}
                fallbackChatKey={webEngineTarget.fallbackChatKey}
                rootPath={webEngineTarget.rootPath}
                projectName={webEngineTarget.projectName}
              />
            )}
          </div>

          {/* Тяжёлые workspace'ы живут в ядре: код вкладки грузится динамически
              при первом открытии, состояние и ошибки ведёт ModuleHost. */}
          {activePanel === "runner" && (
            <RunnerWorkspace
              providerConfig={providerConfig}
              rootPath={rootPath}
              projectName={projectName}
              onSendToRunner={(runnerId) => {
                setRunnerSendTarget(runnerId);
                setRunnerSendOpen(true);
              }}
            />
          )}
        </div>
      </div>

      <SearchOverlay
        open={searchOpen}
        rootPath={rootPath}
        projectName={projectName}
        labels={{
          searchPlaceholder: t.searchPlaceholder,
          noFolderOpened: t.noFolderOpened,
          searching: t.searching,
          results: t.results,
          openFolderFirst: t.openFolderFirst,
          startTypingSearch: t.startTypingSearch,
        }}
        onClose={() => setSearchOpen(false)}
        onOpenResult={handleSearchOpen}
      />


      <PromptCopyModal
        open={promptCopyOpen}
        onClose={() => setPromptCopyOpen(false)}
      />

      <PromptsModal open={promptsOpen} onClose={() => setPromptsOpen(false)} />

      <RunnerSendModal
        open={runnerSendOpen}
        initialRunnerId={runnerSendTarget}
        onClose={() => {
          setRunnerSendOpen(false);
          setRunnerSendTarget(null);
        }}
        onOpenRunnerTab={() => setActivePanel("runner")}
      />

      <McpModal open={mcpOpen} onClose={() => setMcpOpen(false)} />


      <ProvidersModal
        open={providersOpen}
        onClose={() => setProvidersOpen(false)}
        config={providerConfig}
        labels={t}
        onChange={saveProviderConfig}
      />

      <IdeTooltip />
    </div>
  );
};
export { App };
