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
import { AppLanguage, languageNames, Translation } from "../../../app/i18n";
import { ProviderConfig, TokenCountingMode, ParallelSearchMode, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats } from "../../../types";


export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  config: ProviderConfig;
  labels: Translation;
  language: AppLanguage;
  onLanguageChange: (lang: AppLanguage) => void;
  onChange: (config: ProviderConfig) => void | Promise<void | ProviderConfig>;
  /** Tab shown when the window opens. */
  initialTab?: NavTab;
}


type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";

type NavTab = "hub" | "general" | "ai" | "search_memory" | "system";


function keyboardShortcuts(labels: Translation): Array<{ keys: string; action: string }> {
  return [
    { keys: "Ctrl+1", action: labels.shortcutAgent },
    { keys: "Ctrl+2", action: labels.shortcutWebEngine },
    { keys: "Ctrl+3", action: labels.shortcutProxy },
    { keys: "Ctrl+4", action: labels.shortcutRunner },
    { keys: "Ctrl+5", action: labels.shortcutTerminal },
    { keys: "Ctrl+9", action: labels.shortcutUsage },
    { keys: "Ctrl+`", action: labels.shortcutTerminal },
    { keys: "Ctrl+Shift+F", action: labels.shortcutSearch },
    { keys: "Ctrl+,", action: labels.shortcutOpenSettings },
    { keys: "Ctrl+L", action: labels.shortcutFocusChat },
    { keys: "Ctrl+H", action: labels.shortcutChatSwitcher },
    { keys: "Ctrl+R", action: labels.shortcutRunnerSend },
    { keys: "Ctrl+Shift+W", action: labels.shortcutFoldDock },
    { keys: "Mouse ◀", action: labels.shortcutSnippet1 },
    { keys: "Mouse ▶", action: labels.shortcutSnippet2 },
  ];
}


interface FsmState {
  status: SaveStatus;
  draft: ProviderConfig;
  errorMsg: string | null;
  tx: number;
}


type FsmAction =
  | { type: "EDIT"; payload: ProviderConfig }
  | { type: "SAVE_START"; tx: number }
  | { type: "SAVE_OK"; tx: number }
  | { type: "SAVE_ERR"; tx: number; payload: string }
  | { type: "RESET"; payload: ProviderConfig };


const transition = "opacity 180ms cubic-bezier(.22,1,.36,1), transform 180ms cubic-bezier(.22,1,.36,1)";

const uid = (): string => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const MAX_MODEL_CONTEXT_TOKENS = 256000;

const OPENAI_BASE_URL = "https://api.openai.com/v1";

const OPENAI_MODEL = "gpt-4o";

/* Theme primary accent token */
const PRIMARY = "var(--accent)";


function fsmReducer(state: FsmState, action: FsmAction): FsmState {
  switch (action.type) {
    case "EDIT":
      return { ...state, status: "dirty", draft: action.payload, errorMsg: null };
    case "SAVE_START":
      return { ...state, status: "saving", tx: action.tx };
    case "SAVE_OK":
      return action.tx === state.tx ? { ...state, status: "saved", errorMsg: null } : state;
    case "SAVE_ERR":
      return action.tx === state.tx ? { ...state, status: "error", errorMsg: action.payload } : state;
    case "RESET":
      return { status: "idle", draft: action.payload, errorMsg: null, tx: state.tx };
    default:
      return state;
  }
}


class SettingsBoundary extends Component<{ children: ReactNode; labels?: Translation }, { failed: boolean; message: string }> {
  state = { failed: false, message: "" };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, message: error instanceof Error ? error.message : "Configuration render failed" };
  }

  componentDidCatch(error: unknown) {
    console.error("Settings module recovered from an exception", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const labels = this.props.labels;
    return (
      <div className="fixed inset-0 z-50 grid place-items-center px-6" style={{ background: "var(--scrim)" }}>
        <div className="max-w-md text-center">
          <div className="text-[13px] font-semibold text-ink-950">{labels?.settingsRecovered || "Settings recovered"}</div>
          <div className="mt-2 text-[11px] leading-5 text-ink-600">{this.state.message || labels?.configRenderFailed}</div>
          <button
            onClick={() => this.setState({ failed: false, message: "" })}
            className="ui-btn-primary mt-5"
            style={{ willChange: "opacity" }}
          >
            {labels?.restoreVisualContext || "Restore visual context"}
          </button>
        </div>
      </div>
    );
  }
}
export { keyboardShortcuts, transition, uid, MAX_MODEL_CONTEXT_TOKENS, OPENAI_BASE_URL, OPENAI_MODEL, PRIMARY, fsmReducer, SettingsBoundary };
export type { SaveStatus, NavTab, FsmState, FsmAction };
