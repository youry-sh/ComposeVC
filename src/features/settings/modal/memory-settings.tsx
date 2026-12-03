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
  Eye,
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
import { ProviderConfig, TokenCountingMode, ParallelSearchMode, WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats } from "../../../types";
import { SettingsSwitch } from "./field";
import { ModelSelect } from "./model-select";
import { formatBytes } from "./format-bytes";
import type { ModelChoice } from "./model-choice";


/**
 * Global memory: timed dig duration, digger model, automatic journal.
 * Reads/writes <userData>/global-memory/settings.json via globalMemory:* IPC.
 * Every change is saved immediately.
 */
const MemorySettings: React.FC<{ choices: ModelChoice[] }> = ({ choices }) => {
  const [cfg, setCfg] = useState<GlobalMemorySettings | null>(null);
  const [stats, setStats] = useState<GlobalMemoryStats | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const loadStats = useCallback(() => {
    window.lopster
      ?.globalMemoryStats?.()
      .then((next) => {
        if (next && !("ok" in next && next.ok === false)) setStats(next as GlobalMemoryStats);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    window.lopster
      ?.readGlobalMemorySettings?.()
      .then((loaded) => {
        if (cancelled || !loaded) return;
        setCfg(loaded);
      })
      .catch((error: unknown) => {
        if (!cancelled) setErrorMsg(error instanceof Error ? error.message : "Failed to load memory settings");
      });
    loadStats();
    return () => {
      cancelled = true;
    };
  }, [loadStats]);

  const save = useCallback(async (patch: Partial<GlobalMemorySettings>) => {
    setErrorMsg(null);
    setSaved(false);
    try {
      const next = await window.lopster?.writeGlobalMemorySettings?.(patch);
      if (!next) throw new Error("Memory bridge is unavailable");
      if ("ok" in next && next.ok === false) throw new Error(next.error);
      const settings = next as GlobalMemorySettings;
      setCfg(settings);
      setSaved(true);
      window.dispatchEvent(new CustomEvent("composevc-memory-settings", { detail: settings }));
    } catch (error: unknown) {
      setErrorMsg(error instanceof Error ? error.message : "Failed to save memory settings");
    }
  }, []);

  if (!cfg) {
    return <div className="settings-empty">{errorMsg || "Loading memory settings…"}</div>;
  }

  const modelValue = cfg.modelId && choices.some((choice) => choice.value === cfg.modelId) ? cfg.modelId : "";
  const modelMissing = Boolean(cfg.modelId) && !modelValue;

  return (
    <div className="settings-body-scroll settings-chat-scrollbar">
      <div className="settings-section">
        <div className="settings-card">
          <div className="flex h-7 items-center gap-2">
            <Cpu className="h-3.5 w-3.5 shrink-0 text-ink-600" />
            <div className="settings-card-title !mb-0">Модель раскопа памяти</div>
          </div>
          <p className="mt-1 mb-2.5 text-[11px] leading-snug text-ink-500">
            Анализирует прошлые чаты и Markdown-память перед ответом (пусто — модель чата).
          </p>
          <ModelSelect
            value={modelValue}
            choices={choices}
            ariaLabel="Memory model"
            onChange={(next) => void save({ modelId: next || "" })}
          />
          {modelMissing ? (
            <p className="settings-routing-warning mt-2" style={{ color: "var(--danger)" }}>
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span className="min-w-0">Модель «{cfg.modelId}» не найдена — используется модель чата.</span>
            </p>
          ) : null}

          <div className="mt-3 grid gap-2">
            <SettingsSwitch
              checked={Boolean(cfg.confirmOnMemory)}
              label="Подтверждать отправку с памятью"
              hint="Показывать панель подтверждения перед отправкой запроса"
              onChange={(next) => void save({ confirmOnMemory: next })}
            />
            <SettingsSwitch
              checked={Boolean(cfg.autoJournal)}
              label="Автожурнал каждого хода"
              hint="Записывать шаги, файлы и итог в память без вызова модели"
              onChange={(next) => void save({ autoJournal: next })}
            />
          </div>
        </div>

        <div className="settings-card">
          <div className="flex h-7 items-center gap-2">
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-ink-600" />
            <div className="settings-card-title !mb-0">Хранилище</div>
            <button
              type="button"
              onClick={() => void window.lopster?.openGlobalMemoryFolder?.().then(loadStats)}
              className="settings-chip ml-auto"
            >
              Открыть папку
            </button>
          </div>
          {stats ? (
            <>
              <p className="mt-1 break-all font-mono text-[11px] text-ink-700">{stats.root}</p>
              <p className="mt-1 font-mono text-[11px] text-ink-500">
                {stats.journalEntries} записей · {stats.files} md · {formatBytes(stats.bytes)} · чатов:{" "}
                {stats.chats} ({formatBytes(stats.chatBytes)})
              </p>
            </>
          ) : (
            <p className="mt-1 text-[11px] text-ink-500">…</p>
          )}
        </div>

        {errorMsg ? (
          <p className="mt-3 text-[11px]" style={{ color: "var(--danger)" }}>
            {errorMsg}
          </p>
        ) : saved ? (
          <p className="mt-3 text-[11px] text-ink-500">Сохранено.</p>
        ) : null}
      </div>
    </div>
  );
};
export { MemorySettings };
