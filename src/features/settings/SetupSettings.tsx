import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Translation } from "../../app/i18n";
import {
  IcoAlertTriangle,
  IcoAndroid,
  IcoCheckCircle,
  IcoDownload,
  IcoFfmpeg,
  IcoGit,
  IcoGo,
  IcoJava,
  IcoNode,
  IcoPython,
  IcoRust,
  IcoWebSearch,
} from "../../app/titlebar/topIcons";
import "./setupSettings.css";

/**
 * Setup tab — installs the runtimes/tools the agent needs.
 *
 * The renderer is intentionally dumb: it renders `SetupComponent[]` from
 * `setup:scan`, streams `setup:progress` into cards, and calls
 * `setup:install` / `setup:cancel`. Every platform decision (winget vs
 * apt-get vs brew, downloads, sudo) happens in the main process.
 */

type SetupSettingsProps = {
  labels: Translation;
};

type Notice = { kind: "ok" | "err"; text: string };

const ICONS: Record<SetupComponentIcon, React.FC<{ className?: string }>> = {
  python: IcoPython,
  git: IcoGit,
  go: IcoGo,
  rust: IcoRust,
  search: IcoWebSearch,
  node: IcoNode,
  java: IcoJava,
  ffmpeg: IcoFfmpeg,
  android: IcoAndroid,
};

const PLATFORM_LABEL: Record<SetupPlatform, string> = {
  win: "Windows",
  linux: "Linux",
  mac: "macOS",
};

const ACTIVE_STATES = new Set<SetupProgressState>(["checking", "downloading", "installing"]);
const STEPS: Array<{ state: SetupProgressState; label: string }> = [
  { state: "checking", label: "Проверка" },
  { state: "installing", label: "Установка" },
  { state: "done", label: "Готово" },
];

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stepIndex(state: SetupProgressState | undefined): number {
  if (state === "downloading") return 1;
  const index = STEPS.findIndex((step) => step.state === state);
  return index < 0 ? 0 : index;
}

const SetupRow: React.FC<{
  component: SetupComponent;
  progress?: SetupProgress;
  disabled: boolean;
  onInstall: (id: SetupComponentId) => void;
  onCancel: (id: SetupComponentId) => void;
  onManual: (id: SetupComponentId) => void;
}> = ({ component, progress, disabled, onInstall, onCancel, onManual }) => {
  const Icon = ICONS[component.icon] || IcoDownload;
  const state = progress?.state;
  const active = Boolean(state && ACTIVE_STATES.has(state));
  const isInstalled = component.installed || state === "already" || state === "done";
  const version = progress?.version || component.version;
  const errorText = (state === "error" ? progress?.error : null) || component.lastError || null;
  const log = (progress?.log || []).slice(-5);
  const percent = typeof progress?.percent === "number" ? progress.percent : null;
  const currentStep = stepIndex(state);
  const needs = component.requires && component.requires.length ? component.requires : component.dependsOn;

  return (
    <div className={`setup-row${isInstalled ? " is-installed" : ""}${active ? " is-active" : ""}`}>
      <div className="setup-row-main">
        <div className="setup-cell setup-cell-name">
          <Icon className="setup-icon" />
          <div className="min-w-0">
            <div className="setup-name">
              {component.name}
              {component.required && !isInstalled ? <span className="setup-tag">старт</span> : null}
            </div>
            <div className="setup-blurb" title={component.blurb}>
              {component.blurb}
            </div>
          </div>
        </div>

        <div className="setup-cell setup-cell-status">
          {isInstalled ? (
            <>
              <span className="setup-version">{version ? `v${version}` : "установлено"}</span>
              <span className="setup-path" title={component.path || undefined}>
                {component.path || "путь не определён"}
              </span>
            </>
          ) : active ? (
            <span className="setup-step" title={progress?.step}>
              {`${percent !== null ? `${percent}% · ` : ""}${progress?.step || "…"}`}
            </span>
          ) : (
            <>
              <span className="setup-missing">не установлено</span>
              {needs.length ? <span className="setup-path">нужно: {needs.join(", ")}</span> : null}
            </>
          )}
        </div>

        <div className="setup-cell setup-cell-action">
          {isInstalled ? (
            <span className="setup-ok">
              <IcoCheckCircle className="h-3 w-3" />
              готово
            </span>
          ) : active ? (
            <button type="button" className="setup-btn is-danger" onClick={() => onCancel(component.id)}>
              Отмена
            </button>
          ) : (
            <button type="button" className="setup-btn is-primary" disabled={disabled} onClick={() => onInstall(component.id)}>
              Установить
            </button>
          )}
        </div>
      </div>

      {active ? (
        <div className="setup-row-detail">
          <div className="setup-steps">
            {STEPS.map((step, index) => {
              const done = index < currentStep || state === "done";
              const current = index === currentStep && state !== "done";
              return (
                <React.Fragment key={step.state}>
                  {index > 0 ? <span className="setup-steps-sep">→</span> : null}
                  <span className={current ? "is-current" : done ? "is-done" : undefined}>{step.label}</span>
                </React.Fragment>
              );
            })}
          </div>
          {log.length > 0 ? <pre className="setup-log scrollbar-thin">{log.join("\n")}</pre> : null}
        </div>
      ) : null}

      {!active && errorText ? (
        <div className="setup-row-detail setup-row-error">
          <span className="setup-error-text">{errorText}</span>
          <button type="button" className="setup-btn" disabled={disabled} onClick={() => onManual(component.id)}>
            Скачать вручную
          </button>
        </div>
      ) : null}
    </div>
  );
};

export const SetupSettings: React.FC<SetupSettingsProps> = () => {
  const [components, setComponents] = useState<SetupComponent[]>([]);
  const [platform, setPlatform] = useState<SetupPlatform>("win");
  const [progress, setProgress] = useState<Partial<Record<SetupComponentId, SetupProgress>>>({});
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [installingAll, setInstallingAll] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const supported = typeof window !== "undefined" && typeof window.lopster?.setupScan === "function";

  const scan = useCallback(async (showSpinner: boolean) => {
    if (!window.lopster?.setupScan) return;
    if (showSpinner) setScanning(true);
    try {
      const res = await window.lopster.setupScan();
      if (!res) return;
      if (res.ok) {
        setComponents(Array.isArray(res.components) ? res.components : []);
        if (res.platform) setPlatform(res.platform);
        if (res.active) setProgress((prev) => ({ ...prev, ...res.active }));
      } else {
        setNotice({ kind: "err", text: res.error || "Не удалось проверить компоненты" });
      }
    } catch (error) {
      setNotice({ kind: "err", text: errText(error) });
    } finally {
      if (showSpinner) setScanning(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await scan(false);
      if (!cancelled) setLoading(false);
    })();

    const unsubscribe = window.lopster?.onSetupProgress?.((event) => {
      if (!event || !event.id) return;
      setProgress((prev) => ({ ...prev, [event.id]: event }));
      if (event.state === "done" || event.state === "already") {
        setComponents((prev) =>
          prev.map((component) =>
            component.id === event.id
              ? {
                  ...component,
                  installed: true,
                  version: event.version ?? component.version,
                  path: event.path ?? component.path,
                  lastError: null,
                }
              : component
          )
        );
      } else if (event.state === "error") {
        setComponents((prev) =>
          prev.map((component) =>
            component.id === event.id ? { ...component, lastError: event.error || component.lastError } : component
          )
        );
      }
    });

    return () => {
      cancelled = true;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [scan]);

  const install = useCallback(
    async (id: SetupComponentId) => {
      const name = components.find((component) => component.id === id)?.name || id;
      setNotice(null);
      setProgress((prev) => ({ ...prev, [id]: { id, state: "checking", step: "Проверка…", log: [] } }));
      try {
        const res = await window.lopster?.setupInstall(id);
        if (!res) return;
        if (res.ok && res.alreadyInstalled) {
          setComponents((prev) =>
            prev.map((component) =>
              component.id === id
                ? { ...component, installed: true, version: res.version ?? component.version, path: res.path ?? component.path }
                : component
            )
          );
          setNotice({ kind: "ok", text: `${name} уже установлен${res.version ? ` · v${res.version}` : ""}` });
        } else if (res.ok) {
          setComponents((prev) =>
            prev.map((component) =>
              component.id === id
                ? {
                    ...component,
                    installed: true,
                    version: res.version ?? component.version,
                    path: res.path ?? component.path,
                    method: res.method ?? component.method,
                    lastError: null,
                  }
                : component
            )
          );
          setNotice({ kind: "ok", text: `Установлено: ${name}${res.version ? ` · v${res.version}` : ""}` });
        } else {
          const message = res.error || "Установка не завершилась";
          setProgress((prev) => ({
            ...prev,
            [id]: {
              id,
              state: res.cancelled ? "idle" : "error",
              step: res.cancelled ? "Установка отменена" : "Установка не завершилась",
              log: res.log || prev[id]?.log || [],
              error: res.cancelled ? null : message,
            },
          }));
          if (!res.cancelled) setNotice({ kind: "err", text: `${name}: ${message}` });
        }
      } catch (error) {
        setProgress((prev) => ({
          ...prev,
          [id]: { id, state: "error", step: "Ошибка", log: [], error: errText(error) },
        }));
        setNotice({ kind: "err", text: `${name}: ${errText(error)}` });
      } finally {
        void scan(false);
      }
    },
    [components, scan]
  );

  const cancel = useCallback(async (id: SetupComponentId) => {
    try {
      const res = await window.lopster?.setupCancel(id);
      if (res && !res.ok) setNotice({ kind: "err", text: res.error || "Не удалось отменить установку" });
    } catch (error) {
      setNotice({ kind: "err", text: errText(error) });
    }
  }, []);

  const installAll = useCallback(async () => {
    setInstallingAll(true);
    setNotice(null);
    try {
      const res = await window.lopster?.setupInstallAll();
      if (!res) return;
      if (!res.ok) {
        const failed = (res.results || []).filter((entry) => !entry.ok && !entry.alreadyInstalled);
        const names = failed
          .map((entry) => components.find((component) => component.id === entry.id)?.name || entry.id)
          .filter(Boolean);
        setNotice({
          kind: "err",
          text: res.error || (names.length ? `Не установлено: ${names.join(", ")}` : "Установка не завершилась"),
        });
      } else {
        setNotice({ kind: "ok", text: "Все компоненты установлены" });
      }
    } catch (error) {
      setNotice({ kind: "err", text: errText(error) });
    } finally {
      setInstallingAll(false);
      void scan(false);
    }
  }, [components, scan]);

  const openManual = useCallback(async (id: SetupComponentId) => {
    try {
      const res = await window.lopster?.setupOpenManual(id);
      if (res && !res.ok) setNotice({ kind: "err", text: res.error || "Не удалось открыть страницу загрузки" });
    } catch (error) {
      setNotice({ kind: "err", text: errText(error) });
    }
  }, []);

  const openDownloads = useCallback(async () => {
    try {
      const res = await window.lopster?.setupOpenDownloads();
      if (res && !res.ok) setNotice({ kind: "err", text: res.error || "Не удалось открыть папку загрузок" });
    } catch (error) {
      setNotice({ kind: "err", text: errText(error) });
    }
  }, []);

  const installedCount = useMemo(
    () => components.filter((component) => component.installed).length,
    [components]
  );
  const anyActive = useMemo(
    () => Object.values(progress).some((entry) => Boolean(entry && ACTIVE_STATES.has(entry.state))),
    [progress]
  );

  if (loading) {
    return <div className="settings-empty">Проверка установленных компонентов…</div>;
  }

  return (
    <div className="settings-body-scroll">
      <div className="settings-section" style={{ maxWidth: "none" }}>
        {!supported ? (
          <div className="settings-card">
            <div className="flex items-center gap-2">
              <IcoAlertTriangle className="h-4 w-4 shrink-0" style={{ color: "var(--ink-500)" }} />
              <div className="settings-card-title !mb-0">Управление установкой доступно только в приложении</div>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-ink-500">
              Откройте ComposeVC как desktop-приложение: установка запускает системные менеджеры пакетов и не работает в
              браузерной сборке.
            </p>
          </div>
        ) : null}

        <div className="setup-toolbar">
          <span className="setup-toolbar-meta">
            {PLATFORM_LABEL[platform]} · {installedCount} / {components.length} установлено
          </span>
          <div className="setup-toolbar-actions">
            <button
              type="button"
              className="setup-btn"
              disabled={!supported || scanning || anyActive || installingAll}
              onClick={() => {
                setNotice(null);
                void scan(true);
              }}
            >
              {scanning ? "Проверка…" : "Проверить снова"}
            </button>
            <button type="button" className="setup-btn" disabled={!supported} onClick={() => void openDownloads()}>
              Папка загрузок
            </button>
            <button
              type="button"
              className="setup-btn is-primary"
              disabled={!supported || installingAll || anyActive}
              onClick={() => void installAll()}
            >
              {installingAll ? "Установка…" : "Установить всё"}
            </button>
          </div>
        </div>
        {notice ? <p className={`setup-notice${notice.kind === "ok" ? " is-ok" : " is-err"}`}>{notice.text}</p> : null}

        <div className="setup-table" role="table">
          <div className="setup-head" role="row">
            <span>Компонент</span>
            <span>Статус</span>
            <span />
          </div>
          {components.map((component) => (
            <SetupRow
              key={component.id}
              component={component}
              progress={progress[component.id]}
              disabled={!supported}
              onInstall={(id) => void install(id)}
              onCancel={(id) => void cancel(id)}
              onManual={(id) => void openManual(id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

export default SetupSettings;
