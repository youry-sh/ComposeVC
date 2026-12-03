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
  Bot,
  Box,
  BrainCircuit,
  Check,
  FolderOpen,
  ChevronDown,
  Cpu,
  Download,
  Globe,
  Keyboard,
  Layers,
  Loader2,
  Mail,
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
import DevInspectorSettings from "../../devinspector/DevInspectorSettings";
import { SettingsSwitch } from "./field";
import { ModelSelect } from "./model-select";
import type { ModelChoice } from "./model-choice";
import type { AiRuntimeState, RuntimeRow } from "./ai-runtime-state";


const AiRuntimeTab: React.FC<{
  draft: ProviderConfig;
  aiRuntime: AiRuntimeState;
  matches: { inlineHint: boolean };
  choices: ModelChoice[];
  labels: Translation;
  onPatch: (updates: Partial<AiRuntimeState>) => void;
  onTokenCountingMode: (mode: TokenCountingMode) => void;
}> = ({ draft, aiRuntime, matches, choices, labels, onPatch, onTokenCountingMode }) => {
  const readId = (raw?: string) => (typeof raw === "string" ? raw.trim() : "");
  const selectValue = (raw?: string) => {
    const id = readId(raw);
    return id && choices.some((choice) => choice.value === id) ? id : "";
  };
  const inlineHintEnabled = aiRuntime.inlineHintEnabled === true;

  const inlineHintId = readId(aiRuntime.inlineHintModelId);

  const mainModel =
    draft.models.find((model) => model.id === draft.selectedModelId || model.name === draft.selectedModelId) || null;
  const mainProvider = mainModel ? draft.providers.find((provider) => provider.id === mainModel.providerId) : null;
  const mainProviderName = mainModel ? mainProvider?.name || "Unassigned provider" : "";

  const stage = (raw: string, missing: boolean): Omit<RuntimeRow, "key" | "label"> => {
    const choice = raw ? choices.find((item) => item.value === raw) || null : null;
    if (!raw || missing || !choice) {
      return { value: "main model", provider: mainProviderName, inherit: true };
    }
    return { value: choice.modelName, provider: choice.providerName, inherit: false };
  };

  const runtimeRows: RuntimeRow[] = [
    {
      key: "main",
      label: "Main model",
      value: mainModel ? mainModel.name || mainModel.id : "Not selected",
      provider: mainModel ? mainProviderName : "Active chat model",
      inherit: false,
    },
    { key: "autocomplete", label: "Autocomplete", ...stage(inlineHintId, matches.inlineHint) },
  ];

  const routing: Array<{
    key: string;
    title: string;
    description: string;
    titleText: string;
    icon: ReactNode;
    aria: string;
    value: string;
    onChange: (next: string) => void;
    warning: string;
  }> = [
    {
      key: "autocomplete",
      title: "Composer autocomplete",
      description: "Faint ghost text continues the prompt while typing; Tab inserts it. Empty = active chat model.",
      titleText:
        "While you type a prompt, the model continues it as faint ghost text inside the input. Tab inserts the suggestion; keep typing and a fresh one appears.",
      icon: <Wand2 className="h-3.5 w-3.5" />,
      aria: "Composer autocomplete model",
      value: selectValue(aiRuntime.inlineHintModelId),
      onChange: (next) => onPatch({ inlineHintModelId: next || "" }),
      warning:
        inlineHintId && matches.inlineHint
          ? `Saved autocomplete model "${inlineHintId}" is missing — falls back to the main model.`
          : "",
    },
  ];

  return (
    <div className="settings-body-scroll settings-chat-scrollbar">
      <div className="settings-section settings-ai-section">
        <div className="settings-ai-grid">
          <div className="settings-ai-col">
            <div className="settings-card">
              <div className="mb-2 flex items-center gap-2">
                <Layers className="h-3.5 w-3.5 shrink-0 text-ink-600" />
                <div className="settings-card-title !mb-0">Model routing</div>
              </div>
              <p className="mb-3 text-[11px] leading-snug text-ink-500">
                Stage models inherit the active chat model when left empty. The main task always executes with the
                active chat model.
              </p>

              <div className="settings-routing-list">
                {routing.map((row) => (
                  <div key={row.key} className="settings-routing-entry">
                    <div className="settings-routing-row">
                      <span className="settings-routing-icon" title={row.title}>
                        {row.icon}
                      </span>
                      <div className="settings-routing-body">
                        <div className="settings-routing-title" title={row.titleText}>
                          {row.title}
                        </div>
                        <p className="settings-routing-desc" title={row.titleText}>
                          {row.description}
                        </p>
                      </div>
                      <div className="settings-routing-picker">
                        <ModelSelect
                          value={row.value}
                          choices={choices}
                          ariaLabel={row.aria}
                          onChange={row.onChange}
                        />
                      </div>
                    </div>
                    {row.warning ? (
                      <p className="settings-routing-warning" style={{ color: "var(--danger)" }}>
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        <span className="min-w-0">{row.warning}</span>
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            <div className="settings-card">
              <div className="settings-card-title">Composer autocomplete</div>
              <SettingsSwitch
                checked={inlineHintEnabled}
                label={inlineHintEnabled ? "Ghost suggestions on" : "Ghost suggestions off"}
                hint="Tab inserts ghost continuation while typing"
                onChange={(next) => onPatch({ inlineHintEnabled: next })}
              />
            </div>

          </div>

          <aside className="settings-ai-aside">
            <div className="settings-card">
              <div className="mb-2 flex items-center gap-2">
                <Bot className="h-3.5 w-3.5 shrink-0 text-ink-600" />
                <div className="settings-card-title !mb-0">Runtime map</div>
              </div>
              <div className="settings-runtime-map">
                {runtimeRows.map((row) => (
                  <div key={row.key} className="settings-runtime-row">
                    <div className="settings-runtime-label">{row.label}</div>
                    {row.inherit ? (
                      <div className="settings-runtime-value is-inherit">main model</div>
                    ) : (
                      <div className="settings-runtime-value" title={row.value}>
                        {row.value}
                      </div>
                    )}
                    {row.provider ? (
                      <div className="settings-runtime-provider" title={row.provider}>
                        {row.provider}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            <DevInspectorSettings
              providers={draft.providers}
              models={draft.models}
              chatModelId={draft.selectedModelId}
            />

            <div className="settings-card">
              <div className="settings-card-title">{labels.notifications}</div>
              <SettingsSwitch
                checked={aiRuntime.agentCompletionNotifications}
                label={
                  aiRuntime.agentCompletionNotifications
                    ? labels.notifyWhenAgentFinishes
                    : labels.finishNotificationsOff
                }
                onChange={(next) => onPatch({ agentCompletionNotifications: next })}
              />
            </div>

            <div className="settings-card">
              <div className="settings-card-title">Token counting</div>
              <div className="settings-lang-row">
                {[
                  { value: "provider" as const, title: "Provider" },
                  { value: "auto" as const, title: "Estimate" },
                ].map((mode) => {
                  const active = (draft.tokenCountingMode || "provider") === mode.value;
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => onTokenCountingMode(mode.value)}
                      className={`settings-chip ${active ? "is-active" : ""}`}
                    >
                      {mode.title}
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};
export { AiRuntimeTab };
