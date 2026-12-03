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
import { FieldLabel } from "./status-text";
import { Field, SettingsSwitch } from "./field";
import { PARALLEL_MODES } from "./parallel-modes";


/**
 * Web search backends editor — Jina / Parallel keys and the Parallel lever.
 * Reads/writes <userData>/web-search/config.json via the websearch:* IPC.
 * Jina is always in the web_search chain (keyless proxy works without a key);
 * Parallel runs first only when the lever is on and a key is set.
 */
const WebSearchSettings: React.FC = () => {
  const [cfg, setCfg] = useState<WebSearchConfig | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState<"jina" | "parallel" | null>(null);
  const [testResult, setTestResult] = useState<(WebSearchTestResult & { target: "jina" | "parallel" }) | null>(null);

  useEffect(() => {
    let cancelled = false;
    window.lopster
      ?.readWebSearchConfig?.()
      .then((loaded) => {
        if (!cancelled && loaded) setCfg(loaded);
      })
      .catch((error: unknown) => {
        if (!cancelled) setErrorMsg(error instanceof Error ? error.message : "Failed to load web search config");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const set = (patch: Partial<WebSearchConfig>) => {
    setStatus("idle");
    setCfg((prev) => (prev ? { ...prev, ...patch } : (patch as WebSearchConfig)));
  };

  const persist = useCallback(async (next: WebSearchConfig | null) => {
    if (!next) return null;
    const saved = await window.lopster?.writeWebSearchConfig?.(next);
    if (!saved) throw new Error("Web search bridge is unavailable");
    setCfg(saved);
    return saved;
  }, []);

  const save = useCallback(async () => {
    setStatus("saving");
    setErrorMsg(null);
    try {
      await persist(cfg);
      setStatus("saved");
    } catch (error: unknown) {
      setStatus("error");
      setErrorMsg(error instanceof Error ? error.message : "Failed to save web search config");
    }
  }, [cfg, persist]);

  const test = useCallback(
    async (target: "jina" | "parallel") => {
      setTesting(target);
      setTestResult(null);
      setErrorMsg(null);
      try {
        // Persist first so the probe always runs against the latest values.
        await persist(cfg);
        const res = await window.lopster?.testWebSearch?.(target);
        setTestResult(res ? { ...res, target } : null);
      } catch (error: unknown) {
        setErrorMsg(error instanceof Error ? error.message : "Web search test failed");
      } finally {
        setTesting(null);
      }
    },
    [cfg, persist]
  );

  if (!cfg) {
    return <div className="settings-empty">{errorMsg || "Loading web search configuration…"}</div>;
  }

  const parallelReady = Boolean(cfg.parallel_api_key);
  const parallelActive = cfg.parallel_enabled && parallelReady;
  const chain = [parallelActive ? "Parallel" : null, cfg.jina_api_key ? "Jina Search" : "Jina proxy", "DuckDuckGo", "Bing", "Exa"]
    .filter(Boolean)
    .join(" → ");

  const linkBtn = (url: string, text: string) => (
    <button
      type="button"
      onClick={() => void window.lopster?.openExternal?.(url)}
      className="font-mono text-ink-700 underline decoration-dotted underline-offset-2 hover:text-ink-950"
    >
      {text}
    </button>
  );

  return (
    <div className="settings-body-scroll settings-chat-scrollbar">
      <div className="settings-section">
        <div className="settings-card">
          <div className="flex h-7 items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-ink-600" />
              <div className="settings-card-title !mb-0">Web Search · цепочка</div>
            </div>
            <span className="font-mono text-[11px] text-ink-700">{chain}</span>
          </div>

          <div className="mt-3 settings-grid-2">
            <div>
              <Field
                label="Jina API key"
                mono
                type="password"
                value={cfg.jina_api_key}
                placeholder="jina_… (необязательно)"
                onChange={(next) => set({ jina_api_key: next.trim() })}
              />
              <p className="mt-1 text-[10.5px] text-ink-500">
                Работает без ключа; ключ повышает лимиты ({linkBtn("https://jina.ai/api-dashboard", "jina.ai")})
              </p>
            </div>

            <div>
              <Field
                label="Parallel API key"
                mono
                type="password"
                value={cfg.parallel_api_key}
                placeholder="x-api-key"
                onChange={(next) => set({ parallel_api_key: next.trim() })}
              />
              <p className="mt-1 text-[10.5px] text-ink-500">
                Ключ: {linkBtn("https://platform.parallel.ai/settings?tab=api-keys", "platform.parallel.ai")}
              </p>
            </div>

            <div>
              <Field
                label="urlscan API key"
                mono
                type="password"
                value={cfg.urlscan_api_key}
                placeholder="API-Key (необязательно)"
                onChange={(next) => set({ urlscan_api_key: next.trim() })}
              />
              <p className="mt-1 text-[10.5px] text-ink-500">
                Без ключа 30 запр./мин ({linkBtn("https://urlscan.io/user/profile/", "urlscan.io")})
              </p>
            </div>

            <div>
              <Field
                label="Shodan API key (shapi)"
                mono
                type="password"
                value={cfg.shodan_api_key}
                placeholder="ключ (для shapi)"
                onChange={(next) => set({ shodan_api_key: next.trim() })}
              />
              <p className="mt-1 text-[10.5px] text-ink-500">
                Обязателен для shapi ({linkBtn("https://account.shodan.io/", "account.shodan.io")})
              </p>
            </div>
          </div>

          <div className="mt-3 grid gap-2.5">
            <SettingsSwitch
              checked={Boolean(cfg.parallel_enabled)}
              label="Использовать Parallel AI первым"
              hint="При ошибке автоматически откатывается на Jina"
              disabled={!parallelReady && !cfg.parallel_enabled}
              title={parallelReady ? undefined : "Сначала вставьте ключ Parallel"}
              onChange={(next) => set({ parallel_enabled: next })}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel>Режим Parallel</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {PARALLEL_MODES.map((mode) => (
                  <button
                    key={mode.value}
                    type="button"
                    title={mode.hint}
                    onClick={() => set({ parallel_mode: mode.value })}
                    className={`settings-chip ${cfg.parallel_mode === mode.value ? "is-active" : ""}`}
                  >
                    {mode.title}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 pt-2 border-t border-border">
            <button type="button" onClick={save} disabled={status === "saving"} className="ui-btn-primary">
              {status === "saving" ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => test("jina")}
              disabled={testing !== null}
              className="theme-soft"
              style={{ color: "var(--ink-800)" }}
            >
              {testing === "jina" ? "Testing…" : "Test Jina"}
            </button>
            <button
              type="button"
              onClick={() => test("parallel")}
              disabled={testing !== null || !parallelReady}
              className="theme-soft"
              style={{ color: "var(--ink-800)" }}
            >
              {testing === "parallel" ? "Testing…" : "Test Parallel"}
            </button>
            <span className="min-w-0 truncate text-[10px] tracking-[0.03em]" style={{ color: "var(--ink-600)" }}>
              {status === "saved" ? "Saved" : status === "error" ? errorMsg || "Save failed" : errorMsg || ""}
            </span>
          </div>

          {testResult ? (
            <div
              className="mt-2 rounded-md border px-2.5 py-2 text-[11px] leading-snug"
              style={{
                borderColor: testResult.ok ? "var(--border-strong)" : "var(--danger)",
                color: testResult.ok ? "var(--ink-800)" : "var(--danger)",
              }}
            >
              {testResult.ok
                ? `${testResult.target === "parallel" ? "Parallel" : "Jina"} работает: ${testResult.count} результатов через ${testResult.engine} за ${testResult.ms} мс.`
                : `${testResult.target === "parallel" ? "Parallel" : "Jina"}: ${testResult.error || "ошибка"}`}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
export { WebSearchSettings };
