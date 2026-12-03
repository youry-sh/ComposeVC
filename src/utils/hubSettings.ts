import { useEffect, useState } from "react";

export interface HubSettingsState {
  autoStartProxy: boolean;
  autoStartRunner: boolean;
  autoStartLocalMcp: boolean;
  hubAnimations: boolean;
  reduceMotion: boolean;
  restoreLastMode: boolean;
  cliFastRestoreSession: boolean;
}

export const DEFAULT_HUB_SETTINGS: HubSettingsState = {
  autoStartProxy: true,
  autoStartRunner: true,
  autoStartLocalMcp: false,
  hubAnimations: true,
  reduceMotion: false,
  restoreLastMode: false,
  cliFastRestoreSession: true,
};

const STORAGE_KEY = "composevc-hub-settings";
export const LAST_MODE_KEY = "composevc-last-mode";

let memoryState: HubSettingsState = loadFromLocalStorage();
const listeners = new Set<() => void>();

function loadFromLocalStorage(): HubSettingsState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_HUB_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_HUB_SETTINGS };
}

function applyDomEffects(state: HubSettingsState): void {
  try {
    document.documentElement.classList.toggle("cvc-reduce-motion", Boolean(state.reduceMotion));
  } catch {
    /* ignore */
  }
}

export function getHubSettingsSync(): HubSettingsState {
  return memoryState;
}

export async function syncHubSettingsFromMain(): Promise<HubSettingsState> {
  applyDomEffects(memoryState);
  try {
    const res = await window.lopster?.hubGetSettings?.();
    if (res?.ok && res.settings) {
      memoryState = { ...DEFAULT_HUB_SETTINGS, ...res.settings };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryState));
      applyDomEffects(memoryState);
      listeners.forEach((fn) => fn());
    }
  } catch {
    /* ignore */
  }
  return memoryState;
}

export async function updateHubSettings(
  patch: Partial<HubSettingsState>
): Promise<HubSettingsState> {
  memoryState = { ...memoryState, ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryState));
  } catch {
    /* ignore */
  }
  applyDomEffects(memoryState);
  listeners.forEach((fn) => fn());

  try {
    const res = await window.lopster?.hubUpdateSettings?.(patch as Record<string, boolean>);
    if (res?.ok && res.settings) {
      memoryState = { ...DEFAULT_HUB_SETTINGS, ...res.settings };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryState));
      applyDomEffects(memoryState);
      listeners.forEach((fn) => fn());
    }
  } catch {
    /* ignore */
  }
  return memoryState;
}

export function useHubSettings(): [
  HubSettingsState,
  (patch: Partial<HubSettingsState>) => Promise<HubSettingsState>,
] {
  const [state, setState] = useState<HubSettingsState>(memoryState);

  useEffect(() => {
    const onChange = () => setState(memoryState);
    listeners.add(onChange);
    void syncHubSettingsFromMain();
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  return [state, updateHubSettings];
}
