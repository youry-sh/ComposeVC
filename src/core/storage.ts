/**
 * Персистентность настроек ядра.
 *
 * Никакого localStorage: состояние ядра — данные приложения, они живут в
 * userData через узкий IPC-мост (`kernel:settings:*`). В web-сборке без
 * Electron мост отсутствует, и ядро работает на memory-адаптере.
 */

export interface KernelSettings {
  version: 1;
  /** Отключённые модули. Всё остальное считается включённым. */
  disabled: string[];
}

export interface KernelStorage {
  load(): Promise<KernelSettings>;
  save(settings: KernelSettings): Promise<void>;
}

const MODULE_ID = /^[a-z][a-z0-9-]{0,63}$/i;

export const DEFAULT_SETTINGS: KernelSettings = { version: 1, disabled: [] };

export function normalizeSettings(input: unknown): KernelSettings {
  const raw = input && typeof input === "object" ? (input as { disabled?: unknown }) : null;
  const list = Array.isArray(raw?.disabled) ? raw.disabled : [];
  const disabled = list
    .filter((value): value is string => typeof value === "string" && MODULE_ID.test(value))
    .map((value) => value.toLowerCase());
  return { version: 1, disabled: [...new Set(disabled)].sort() };
}

export function createMemoryStorage(initial?: KernelSettings): KernelStorage {
  let settings = normalizeSettings(initial ?? DEFAULT_SETTINGS);
  return {
    async load() {
      return normalizeSettings(settings);
    },
    async save(next) {
      settings = normalizeSettings(next);
    },
  };
}

interface KernelSettingsBridge {
  kernelSettingsGet?: () => Promise<{ ok?: boolean; settings?: unknown; error?: string }>;
  kernelSettingsSet?: (patch: { disabled: string[] }) => Promise<{
    ok?: boolean;
    settings?: unknown;
    error?: string;
  }>;
}

const bridge = (): KernelSettingsBridge | null => {
  const api = (window as unknown as { lopster?: KernelSettingsBridge }).lopster;
  return api && typeof api === "object" ? api : null;
};

export function createBridgeStorage(): KernelStorage {
  return {
    async load() {
      const api = bridge();
      if (!api?.kernelSettingsGet) return normalizeSettings(DEFAULT_SETTINGS);
      const result = await api.kernelSettingsGet();
      if (result && result.ok === false) {
        throw new Error(result.error || "Не удалось прочитать настройки ядра");
      }
      return normalizeSettings(result?.settings);
    },
    async save(settings) {
      const api = bridge();
      if (!api?.kernelSettingsSet) return;
      const result = await api.kernelSettingsSet({ disabled: normalizeSettings(settings).disabled });
      if (result && result.ok === false) {
        throw new Error(result.error || "Не удалось сохранить настройки ядра");
      }
    },
  };
}
