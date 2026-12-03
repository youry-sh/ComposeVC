import React, {
  Component,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  AudioLines,
  Bot,
  BrainCircuit,
  Check,
  FolderOpen,
  ChevronDown,
  Cpu,
  Download,
  Eye,
  Globe,
  Keyboard,
  Layers,
  Loader2,
  Mouse,
  Palette,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { AppLanguage, languageNames, Translation } from "../../../app/i18n";
import { ProviderConfig, TokenCountingMode, ParallelSearchMode, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats } from "../../../types";
import {
  DEFAULT_MOUSE_SNIPPETS,
  loadMouseSnippets,
  MouseSnippetsConfig,
  saveMouseSnippets,
} from "../../../utils/mouseSnippets";
import ChatMonoScroll from "../../chat/ui/ChatMonoScroll";
import SetupSettings from "../SetupSettings";
import { IcoDownload } from "../../../app/titlebar/topIcons";
import { fsmReducer, keyboardShortcuts, PRIMARY } from "./settings-modal-props";
import { NavItem, StatusText } from "./status-text";
import { SettingsSwitch, UiSelect } from "./field";
import { buildModelChoices } from "./model-choice";
import { AiRuntimeTab } from "./ai-runtime-tab";
import { MemorySettings } from "./memory-settings";
import { WebSearchSettings } from "./web-search-settings";
import type { SettingsModalProps, NavTab, SaveStatus } from "./settings-modal-props";
import "./settings-unified.css";
import { LayoutGrid } from "lucide-react";
import { HubSettingsSection } from "../HubSettingsSection";


const SettingsContent: React.FC<SettingsModalProps> = ({ open, onClose, config, labels, language, onLanguageChange, onChange, initialTab }) => {
  const [state, dispatch] = useReducer(fsmReducer, { status: "idle", draft: config, errorMsg: null, tx: 0 });
  const [activeTab, setActiveTab] = useState<NavTab>(initialTab ?? "general");
  useEffect(() => {
    if (open && initialTab) setActiveTab(initialTab);
  }, [open, initialTab]);
  const [mouseSnippets, setMouseSnippets] = useState<MouseSnippetsConfig>(() =>
    typeof window !== "undefined" ? loadMouseSnippets() : { ...DEFAULT_MOUSE_SNIPPETS }
  );
  const txRef = useRef(0);
  const statusRef = useRef<SaveStatus>("idle");

  useEffect(() => { statusRef.current = state.status; }, [state.status]);
  useEffect(() => {
    if (!open) {
      dispatch({ type: "RESET", payload: config });
      return;
    }
    if (statusRef.current === "idle" || statusRef.current === "saved") {
      dispatch({ type: "RESET", payload: config });
    }
  }, [config, open]);

  useEffect(() => {
    if (open) setMouseSnippets(loadMouseSnippets());
  }, [open]);

  /* ── App data backup: one ZIP with everything userData holds ───────────── */
  const [backupBusy, setBackupBusy] = useState<null | "export" | "import">(null);
  const [backupStatus, setBackupStatus] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(
    null
  );
  const [backupNeedsRestart, setBackupNeedsRestart] = useState(false);

  const backupFill = (template: string, vars: Record<string, string>) =>
    template.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? `{${key}}`);

  const backupSize = (bytes?: number) => {
    const value = Number(bytes) || 0;
    if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
    if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
  };

  const runBackupExport = async () => {
    const api = window.lopster;
    if (!api?.userDataExport) {
      setBackupStatus({ kind: "err", text: labels.backupUnavailable });
      return;
    }
    setBackupBusy("export");
    setBackupStatus(null);
    try {
      const res = await api.userDataExport();
      if (res.canceled) {
        setBackupStatus({ kind: "info", text: labels.backupCanceled });
      } else if (!res.ok) {
        setBackupStatus({
          kind: "err",
          text: backupFill(labels.backupFailed, { error: res.error || "unknown" }),
        });
      } else {
        setBackupStatus({
          kind: "ok",
          text: backupFill(labels.backupExportDone, {
            size: backupSize(res.zipBytes),
            files: String(res.files ?? 0),
          }),
        });
      }
    } catch (error) {
      setBackupStatus({
        kind: "err",
        text: backupFill(labels.backupFailed, {
          error: error instanceof Error ? error.message : String(error),
        }),
      });
    } finally {
      setBackupBusy(null);
    }
  };

  const runBackupImport = async () => {
    const api = window.lopster;
    if (!api?.userDataImport) {
      setBackupStatus({ kind: "err", text: labels.backupUnavailable });
      return;
    }
    setBackupBusy("import");
    setBackupStatus(null);
    try {
      const res = await api.userDataImport();
      if (res.canceled) {
        setBackupStatus({ kind: "info", text: labels.backupCanceled });
      } else if (!res.ok) {
        setBackupStatus({
          kind: "err",
          text: backupFill(labels.backupFailed, { error: res.error || "unknown" }),
        });
      } else {
        setBackupNeedsRestart(Boolean(res.restartRequired));
        setBackupStatus({
          kind: "ok",
          text: backupFill(labels.backupImportDone, { files: String(res.written ?? 0) }),
        });
      }
    } catch (error) {
      setBackupStatus({
        kind: "err",
        text: backupFill(labels.backupFailed, {
          error: error instanceof Error ? error.message : String(error),
        }),
      });
    } finally {
      setBackupBusy(null);
    }
  };

  const updateMouseSnippets = (next: MouseSnippetsConfig) => {
    setMouseSnippets(next);
    saveMouseSnippets(next);
  };

  const commitConfig = useCallback((next: ProviderConfig) => {
    const tx = ++txRef.current;
    dispatch({ type: "EDIT", payload: next });
    dispatch({ type: "SAVE_START", tx });
    Promise.resolve()
      .then(() => onChange(next))
      .then((saved) => {
        if (saved && typeof saved === "object" && Array.isArray((saved as ProviderConfig).providers)) {
          dispatch({ type: "RESET", payload: saved as ProviderConfig });
        }
        dispatch({ type: "SAVE_OK", tx });
      })
      .catch((error: unknown) => dispatch({ type: "SAVE_ERR", tx, payload: error instanceof Error ? error.message : labels.failedToSaveConfig }));
  }, [onChange, labels.failedToSaveConfig]);

  if (!open) return null;

  const draft = state.draft;
  const aiRuntime = draft.aiRuntime || {
    agentCompletionNotifications: true,
    inlineHintEnabled: false,
    inlineHintModelId: "",
  };
  const inlineHintModelId =
    typeof aiRuntime.inlineHintModelId === "string" ? aiRuntime.inlineHintModelId.trim() : "";
  const inlineHintModelMatch = inlineHintModelId
    ? draft.models.find((m) => m.id === inlineHintModelId || m.name === inlineHintModelId)
    : null;
  const modelChoices = buildModelChoices(draft);

  const updateAiRuntime = (updates: Partial<typeof aiRuntime>) => commitConfig({ ...draft, aiRuntime: { ...aiRuntime, ...updates } });
  const tabTitle = {
    hub: "Хаб и запуск",
    general: `${labels.appearance} · ${labels.settingsShortcuts}`,
    ai: labels.settingsAiRuntime,
    search_memory: "Поиск и Память",
    system: "Среды",
  }[activeTab];
  const tabSubtitle = {
    hub: "Автозапуск сервисов, графика и восстановление сессий",
    general: "Язык, резервная копия, мышь и клавиши",
    ai: "Модели, маршрутизация и автодополнение",
    search_memory: "Jina, Parallel, urlscan, Shodan и глобальная память",
    system: "Локальные среды",
  }[activeTab];

  return (
    <div className="settings-scrim animate-fade-in" onClick={onClose}>
      <div
        className="settings-modal"
        onClick={(event) => event.stopPropagation()}
        style={{ contain: "layout paint", transform: "translateZ(0)" }}
      >
        <aside className="settings-rail">
          <div className="settings-rail-brand">
            <div className="min-w-0">
              <div className="settings-rail-brand-title">Настройки</div>
              <div className="settings-rail-brand-sub">ComposeVC</div>
            </div>
          </div>
          <nav className="settings-rail-nav scrollbar-thin">
            <NavItem
              active={activeTab === "hub"}
              icon={<LayoutGrid className="h-4 w-4" />}
              label="Хаб и запуск"
              hint="Автозапуск · Графика"
              onClick={() => setActiveTab("hub")}
            />
            <NavItem
              active={activeTab === "general"}
              icon={<Palette className="h-4 w-4" />}
              label="Общие и Ввод"
              hint="Язык · ZIP · Хоткеи"
              onClick={() => setActiveTab("general")}
            />
            <NavItem
              active={activeTab === "ai"}
              icon={<Cpu className="h-4 w-4" />}
              label="AI Runtime"
              hint="Модели · Маршруты"
              onClick={() => setActiveTab("ai")}
            />
            <NavItem
              active={activeTab === "search_memory"}
              icon={<BrainCircuit className="h-4 w-4" />}
              label="Поиск и Память"
              hint="Web · Memory"
              onClick={() => setActiveTab("search_memory")}
            />
            <NavItem
              active={activeTab === "system"}
              icon={<IcoDownload className="h-4 w-4" />}
              label="Среды"
              hint="Setup"
              onClick={() => setActiveTab("system")}
            />
          </nav>
          <div className="settings-rail-foot">
            <StatusText status={state.status} errorMsg={state.errorMsg} labels={labels} />
          </div>
        </aside>

        <section className="settings-main">
          <header className="settings-header">
            <div className="min-w-0 flex items-center gap-3">
              <div className="settings-header-mark">C</div>
              <div className="min-w-0">
                <h2 className="settings-header-title truncate">{tabTitle}</h2>
                <p className="settings-header-subtitle">{tabSubtitle}</p>
              </div>
            </div>
            <div className="settings-header-actions">
              <button type="button" onClick={onClose} aria-label={labels.close} className="settings-icon-btn">
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>

          <ChatMonoScroll className="settings-modal-scroll">
          <div className="settings-body settings-body-all">
            {activeTab === "hub" && <HubSettingsSection />}
            {activeTab === "general" && (
              <div className="settings-unified-stack">
                <div className="settings-grid-2">
                  <div className="settings-card">
                    <div className="settings-card-title">{labels.languages}</div>
                    <div className="settings-lang-row">
                      {(Object.keys(languageNames) as AppLanguage[]).map((code) => {
                        const selected = language === code;
                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => onLanguageChange(code)}
                            className={`settings-chip ${selected ? "is-active" : ""}`}
                          >
                            {languageNames[code]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className="flex h-6 items-center gap-2 mb-2.5">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ink-600" />
                      <div className="settings-card-title !mb-0">{labels.backupTitle}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={runBackupExport}
                        disabled={backupBusy !== null}
                        className="ui-btn-primary inline-flex h-7 items-center gap-1.5 px-2.5 text-[11px] disabled:opacity-50"
                      >
                        {backupBusy === "export" ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Download className="h-3 w-3" />
                        )}
                        {backupBusy === "export" ? labels.backupBusyExport : labels.backupExport}
                      </button>
                      <button
                        type="button"
                        onClick={runBackupImport}
                        disabled={backupBusy !== null}
                        className="ui-btn-ghost inline-flex h-7 items-center gap-1.5 px-2.5 text-[11px] disabled:opacity-50"
                      >
                        {backupBusy === "import" ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Upload className="h-3 w-3" />
                        )}
                        {backupBusy === "import" ? labels.backupBusyImport : labels.backupImport}
                      </button>
                      {backupNeedsRestart && (
                        <button
                          type="button"
                          onClick={() => {
                            void window.lopster?.appRelaunch?.();
                          }}
                          className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-ink-300 px-2.5 text-[11px] text-ink-800 outline-none transition-colors hover:border-ink-500 hover:bg-ink-100 hover:text-ink-950"
                        >
                          <RotateCw className="h-3 w-3" />
                          {labels.backupRestart}
                        </button>
                      )}
                    </div>
                    {backupStatus && (
                      <p
                        className={`mt-2 min-w-0 break-words text-[11px] leading-snug ${
                          backupStatus.kind === "err"
                            ? "text-status-err"
                            : backupStatus.kind === "ok"
                              ? "text-ink-800"
                              : "text-ink-500"
                        }`}
                      >
                        {backupStatus.text}
                      </p>
                    )}
                  </div>
                </div>

                <div className="settings-card">
                  <div className="flex items-center gap-2 mb-2.5">
                    <Mouse className="h-3.5 w-3.5 shrink-0 text-ink-600" />
                    <div className="settings-card-title !mb-0">{labels.mouseSnippets}</div>
                  </div>
                  <div className="settings-grid-2 mb-2.5">
                    <SettingsSwitch
                      checked={mouseSnippets.enabled}
                      label={mouseSnippets.enabled ? labels.snippetsOn : labels.snippetsOff}
                      onChange={(next) => updateMouseSnippets({ ...mouseSnippets, enabled: next })}
                    />
                    <SettingsSwitch
                      checked={mouseSnippets.append}
                      label={mouseSnippets.append ? labels.appendToInput : labels.replaceInput}
                      onChange={(next) => updateMouseSnippets({ ...mouseSnippets, append: next })}
                    />
                  </div>

                  <div className="mt-2 settings-grid-2">
                    {([1, 2] as const).map((slotNum) => {
                      const key = slotNum === 1 ? "slot1" : "slot2";
                      const slot = mouseSnippets[key];
                      return (
                        <div key={key} className="min-w-0">
                          <div className="mb-1.5 flex h-7 items-center justify-between gap-2">
                            <span className="text-[10px] font-medium uppercase tracking-[0.1em] text-ink-500">
                              {labels.slotN.replace("{n}", String(slotNum))}
                            </span>
                            <UiSelect
                              compact
                              className="w-[7.5rem] shrink-0"
                              ariaLabel={labels.mouseSlotAria.replace("{n}", String(slotNum))}
                              value={String(slot.button === 4 ? 4 : 3)}
                              options={[
                                { value: "3", label: labels.mouseBack },
                                { value: "4", label: labels.mouseForward },
                              ]}
                              onChange={(next) => {
                                const button = next === "4" ? 4 : 3;
                                updateMouseSnippets({
                                  ...mouseSnippets,
                                  [key]: { ...slot, button },
                                });
                              }}
                            />
                          </div>
                          <textarea
                            value={slot.text}
                            onChange={(e) =>
                              updateMouseSnippets({
                                ...mouseSnippets,
                                [key]: { ...slot, text: e.target.value },
                              })
                            }
                            rows={2}
                            placeholder={labels.mouseSnippetPlaceholder}
                            className="settings-field-textarea"
                            style={{ caretColor: PRIMARY }}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="settings-card">
                  <div className="flex items-center gap-2 mb-3">
                    <Keyboard className="h-3.5 w-3.5 shrink-0 text-ink-600" />
                    <div className="settings-card-title !mb-0">{labels.settingsShortcuts}</div>
                  </div>
                  <div className="settings-grid-2">
                    {keyboardShortcuts(labels).map((item) => (
                      <div key={item.keys} className="settings-shortcut-row">
                        <kbd className="settings-kbd">{item.keys}</kbd>
                        <div className="min-w-0 text-[12px] leading-5 text-ink-800">{item.action}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "ai" && (
              <div className="settings-unified-stack">
                <AiRuntimeTab
                  draft={draft}
                  aiRuntime={aiRuntime}
                  matches={{
                    inlineHint: !!inlineHintModelId && !inlineHintModelMatch,
                  }}
                  choices={modelChoices}
                  labels={labels}
                  onPatch={updateAiRuntime}
                  onTokenCountingMode={(mode) => commitConfig({ ...draft, tokenCountingMode: mode })}
                />
              </div>
            )}

            {activeTab === "search_memory" && (
              <div className="settings-unified-stack">
                <WebSearchSettings />
                <MemorySettings choices={modelChoices} />
              </div>
            )}

            {activeTab === "system" && (
              <div className="settings-unified-stack">
                <SetupSettings labels={labels} />
              </div>
            )}

          </div>
          </ChatMonoScroll>
        </section>
      </div>
    </div>
  );
};
export { SettingsContent };
