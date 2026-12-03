import React, { useCallback, useEffect, useRef, useState } from "react";
import SettingsModal from "./SettingsModal";
import type { SettingsModalProps } from "./modal/settings-modal-props";
import { applyLanguage, getStoredLanguage, translations, type AppLanguage } from "../../app/i18n";
import type { ProviderConfig } from "../../types";

/**
 * The one settings window of the app. It lives at the shell level (next to the hub),
 * so it opens from the hub gear and from Coding's hotkey alike, and it carries the
 * hub/launch toggles together with the AI, search, memory and environment settings.
 */
type SettingsTab = NonNullable<SettingsModalProps["initialTab"]>;
type SettingsAction = { action: "open" | "toggle" | "close"; tab?: SettingsTab };

const SETTINGS_EVENT = "cvc:app-settings";
/** Fired after settings saved the provider config; Coding mirrors it into its own state. */
export const PROVIDER_CONFIG_EVENT = "cvc:provider-config";
/** Fired after the UI language changed in settings. */
export const LANGUAGE_EVENT = "cvc:language";

function emit(detail: SettingsAction) {
  window.dispatchEvent(new CustomEvent<SettingsAction>(SETTINGS_EVENT, { detail }));
}
export const openAppSettings = (tab?: SettingsTab) => emit({ action: "open", tab });
export const toggleAppSettings = () => emit({ action: "toggle" });
export const closeAppSettings = () => emit({ action: "close" });

export const AppSettings: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SettingsTab>("hub");
  const [config, setConfig] = useState<ProviderConfig | null>(null);
  const [language, setLanguage] = useState<AppLanguage>(() => getStoredLanguage());
  const saveSeq = useRef(0);

  useEffect(() => {
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent<SettingsAction>).detail;
      if (!detail) return;
      if (detail.action === "close") setOpen(false);
      else if (detail.action === "toggle") setOpen((v) => !v);
      else {
        if (detail.tab) setTab(detail.tab);
        setOpen(true);
      }
    };
    window.addEventListener(SETTINGS_EVENT, onAction);
    return () => window.removeEventListener(SETTINGS_EVENT, onAction);
  }, []);

  useEffect(() => {
    if (!open) return;
    setLanguage(getStoredLanguage());
    void window.lopster?.readProviderConfig().then((next) => setConfig(next as ProviderConfig));
  }, [open]);

  const save = useCallback(async (next: ProviderConfig) => {
    const seq = ++saveSeq.current;
    setConfig(next);
    const saved = (await window.lopster?.writeProviderConfig(next)) as ProviderConfig | undefined;
    const merged = (saved && typeof saved === "object" ? saved : next) as ProviderConfig;
    // Saves fire per keystroke; only the newest result may land in state.
    if (seq === saveSeq.current) setConfig(merged);
    window.dispatchEvent(new CustomEvent<ProviderConfig>(PROVIDER_CONFIG_EVENT, { detail: merged }));
    return merged;
  }, []);

  const changeLanguage = useCallback((lang: AppLanguage) => {
    setLanguage(lang);
    applyLanguage(lang);
    window.dispatchEvent(new CustomEvent<AppLanguage>(LANGUAGE_EVENT, { detail: lang }));
  }, []);

  if (!config) return null;
  return (
    <SettingsModal
      open={open}
      onClose={() => setOpen(false)}
      initialTab={tab}
      config={config}
      labels={translations[language]}
      language={language}
      onLanguageChange={changeLanguage}
      onChange={save}
    />
  );
};
