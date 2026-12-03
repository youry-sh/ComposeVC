import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Boxes,
  Cpu,
  Layers,
  Loader2,
  Play,
  Power,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import { kernel } from "../../core";
import { errorMessage } from "../../core/errors";
import { useKernelSnapshot } from "../../core/react/useKernel";
import type { ModuleRecord, ModuleState } from "../../core/types";
import type { LogHistogramResult } from "../../modules/kernel/tasks/log-histogram";
import "./KernelWorkspace.css";

/**
 * Инспектор ядра.
 *
 * Показывает ровно то, чем управляет ядро: список модулей, их состояние и
 * зависимости, счётчики изоляции и журнал жизненного цикла. Никакой отдельной
 * бизнес-логики здесь нет — только `kernel.snapshot()` и команды фасада.
 */

type Filter = "all" | "loaded" | "issues" | "off";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "loaded", label: "Загружены" },
  { id: "issues", label: "Ошибки" },
  { id: "off", label: "Выкл" },
];

const STATE_LABEL: Record<ModuleState, string> = {
  registered: "not loaded",
  loading: "loading",
  ready: "ready",
  active: "active",
  failed: "failed",
  disposed: "disposed",
};

const formatMs = (value: number | null | undefined): string => {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(1)} s`;
};

const formatTime = (at: number): string => {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

const matchesFilter = (record: ModuleRecord, filter: Filter): boolean => {
  if (filter === "loaded") return record.state === "active" || record.state === "ready";
  if (filter === "issues") return record.state === "failed" || Boolean(record.error);
  if (filter === "off") return !record.enabled;
  return true;
};

const StateDot: React.FC<{ state: ModuleState; enabled: boolean }> = ({ state, enabled }) => (
  <span
    className={`kw-dot is-${enabled ? state : "off"}`}
    aria-label={enabled ? STATE_LABEL[state] : "disabled"}
    title={enabled ? STATE_LABEL[state] : "disabled"}
  />
);

const Stat: React.FC<{ label: string; value: React.ReactNode; mono?: boolean }> = ({
  label,
  value,
  mono = true,
}) => (
  <div className="kw-stat">
    <span className="kw-stat-label">{label}</span>
    <span className={mono ? "kw-stat-value is-mono" : "kw-stat-value"}>{value}</span>
  </div>
);

const Section: React.FC<{ title: string; aside?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  aside,
  children,
}) => (
  <section className="kw-section">
    <header className="kw-section-head">
      <h3>{title}</h3>
      {aside ? <span className="kw-section-aside">{aside}</span> : null}
    </header>
    {children}
  </section>
);

const KernelWorkspace: React.FC = () => {
  const snapshot = useKernelSnapshot();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [pending, setPending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<LogHistogramResult | null>(null);
  const [analysisMs, setAnalysisMs] = useState<number | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [logScope, setLogScope] = useState<"selected" | "all">("all");

  const modules = snapshot.modules;
  const selected = useMemo(
    () => modules.find((module) => module.id === selectedId) ?? modules[0] ?? null,
    [modules, selectedId]
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return modules.filter((module) => {
      if (!matchesFilter(module, filter)) return false;
      if (!needle) return true;
      return (
        module.id.toLowerCase().includes(needle) ||
        module.title.toLowerCase().includes(needle) ||
        (module.description ?? "").toLowerCase().includes(needle)
      );
    });
  }, [modules, filter, query]);

  const counts = useMemo(
    () => ({
      all: modules.length,
      loaded: modules.filter((module) => matchesFilter(module, "loaded")).length,
      issues: modules.filter((module) => matchesFilter(module, "issues")).length,
      off: modules.filter((module) => matchesFilter(module, "off")).length,
    }),
    [modules]
  );

  /**
   * Авто-старт ВЫКЛЮЧЕН по умолчанию: открытие инспектора не должно в фоне
   * поднимать все модули (Proxy и т.д.). Это перегружало рендерер и
   * могло уронить всё приложение при простом переключении вкладок. Панель
   * только показывает состояние; активация — вручную из карточки модуля.
   */
  const [autoStart, setAutoStart] = useState(false);
  const autoHeld = useRef<Set<string>>(new Set());
  const enabledSignature = useMemo(
    () =>
      modules
        .filter((module) => module.enabled)
        .map((module) => module.id)
        .sort()
        .join("|"),
    [modules]
  );

  // Ушли из панели — снимаем только свои ссылки, чужие refcount не трогаем.
  useEffect(() => {
    const held = autoHeld.current;
    return () => {
      for (const id of [...held]) kernel.release(id);
      held.clear();
    };
  }, []);

  useEffect(() => {
    const held = autoHeld.current;
    if (!autoStart) {
      for (const id of [...held]) {
        held.delete(id);
        kernel.release(id);
      }
      return;
    }

    const enabled = new Set(
      modules.filter((module) => module.enabled).map((module) => module.id)
    );
    for (const id of [...held]) {
      if (enabled.has(id)) continue;
      held.delete(id);
      kernel.release(id);
    }

    let cancelled = false;
    const pending = [...enabled].filter((id) => !held.has(id));
    if (pending.length === 0) return;

    void (async () => {
      for (const id of pending) {
        if (cancelled) return;
        try {
          await kernel.acquire(id, "ui:kernel:auto");
          if (cancelled) kernel.release(id);
          else held.add(id);
        } catch {
          // Причина уже в faults/журнале ядра — список покажет failed/disabled.
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // Зависимость — только состав включённых модулей: переход registered→active
    // не должен перезапускать авто-старт (иначе бесконечный acquire/release).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, enabledSignature]);

  const run = useCallback(async (key: string, action: () => Promise<void>) => {
    setPending(key);
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setPending(null);
    }
  }, []);

  const analyzeLog = useCallback(async () => {
    setAnalysisError(null);
    const started = performance.now();
    try {
      const result = await kernel.isolate.run<LogHistogramResult>("kernel/log-histogram", {
        entries: snapshot.log,
        buckets: 10,
      });
      setAnalysis(result);
      setAnalysisMs(Math.round(performance.now() - started));
    } catch (error) {
      setAnalysisError(errorMessage(error));
    }
  }, [snapshot.log]);

  const logEntries = useMemo(() => {
    const scoped =
      logScope === "selected" && selected
        ? snapshot.log.filter((entry) => entry.moduleId === selected.id)
        : snapshot.log;
    return scoped.slice(-16).reverse();
  }, [snapshot.log, logScope, selected]);

  const globalCapabilities = useMemo(
    () => new Map(snapshot.capabilities.map((capability) => [capability.name, capability.moduleId])),
    [snapshot.capabilities]
  );
  const ownedCapabilities = useMemo(
    () =>
      selected
        ? snapshot.capabilities.filter((capability) => capability.moduleId === selected.id)
        : [],
    [snapshot.capabilities, selected]
  );

  const isolate = snapshot.isolate;
  const isKernelPanel = selected?.id === "kernel";
  const maxBucket = analysis
    ? analysis.buckets.reduce((peak, bucket) => Math.max(peak, bucket.count), 0)
    : 0;

  return (
    <div className="kw">
      <div className="kw-topbar">
        <h1>Kernel</h1>
        <span className="kw-version">v{kernel.version}</span>
        <span className="kw-topbar-meta">
          {snapshot.counts.active}/{snapshot.counts.total} active · {snapshot.counts.loaded} loaded ·{" "}
          {snapshot.counts.disabled} off
        </span>
        <span className="kw-topbar-spacer" />
        <span className={`kw-live${snapshot.booted ? " is-on" : ""}`}>
          {snapshot.booted ? "booted" : "booting"}
        </span>
        <span className="kw-toggle">
          <button
            type="button"
            role="switch"
            aria-checked={autoStart}
            aria-label="Авто-старт модулей"
            className={`kw-switch${autoStart ? " is-on" : ""}`}
            onClick={() => setAutoStart((value) => !value)}
            title={
              autoStart
                ? "Все включённые модули активируются при открытии панели — может сильно нагрузить рендерер"
                : "Авто-старт выключен (рекомендуется): модули активируются только вручную"
            }
          >
            <span className="kw-switch-dot" />
          </button>
          <span className="kw-toggle-label">Auto</span>
        </span>
        <button
          type="button"
          className="kw-btn"
          onClick={() => kernel.isolate.prewarm()}
          disabled={!isolate.supported}
          title="Поднять worker'ы заранее"
        >
          <Cpu aria-hidden />
          <span>Prewarm</span>
        </button>
      </div>

      <div className="kw-body">
        <aside className="kw-list">
          <div className="kw-list-tools">
            <label className="kw-search">
              <Search aria-hidden />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Поиск модуля"
                spellCheck={false}
                aria-label="Поиск модуля"
              />
              {query ? (
                <button
                  type="button"
                  className="kw-search-clear"
                  onClick={() => setQuery("")}
                  title="Очистить"
                  aria-label="Очистить поиск"
                >
                  <X aria-hidden />
                </button>
              ) : null}
            </label>
            <div className="kw-filters" role="group" aria-label="Фильтр модулей">
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`kw-filter${filter === item.id ? " is-active" : ""}`}
                  onClick={() => setFilter(item.id)}
                  aria-pressed={filter === item.id}
                  title={`${item.label}: ${counts[item.id]}`}
                >
                  <span>{item.label}</span>
                  <span className="kw-filter-count">{counts[item.id]}</span>
                </button>
              ))}
            </div>
          </div>

          <ChatMonoScroll className="kw-scroll">
            <div className="kw-rows">
              {filtered.length === 0 ? (
                <p className="kw-empty">
                  {modules.length === 0
                    ? "Модули не найдены. Проверьте src/modules/*/module.ts."
                    : "Ничего не подходит под фильтр."}
                </p>
              ) : (
                filtered.map((module) => (
                  <button
                    key={module.id}
                    type="button"
                    className={`kw-row${selected?.id === module.id ? " is-active" : ""}`}
                    onClick={() => setSelectedId(module.id)}
                    aria-pressed={selected?.id === module.id}
                  >
                    <StateDot state={module.state} enabled={module.enabled} />
                    <span className="kw-row-text">
                      <span className="kw-row-title">{module.title}</span>
                      <span className="kw-row-id">{module.id}</span>
                    </span>
                    <span className="kw-row-side">
                      <span className="kw-row-state">{module.enabled ? STATE_LABEL[module.state] : "off"}</span>
                      <span className="kw-row-ms">
                        {module.loadMs == null ? "—" : `${Math.round(module.loadMs)}ms`}
                      </span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </ChatMonoScroll>
        </aside>

        <section className="kw-detail">
          <ChatMonoScroll className="kw-scroll">
            <div className="kw-detail-inner">
              {!selected ? (
                <div className="kw-blank">
                  <Boxes aria-hidden />
                  <p className="kw-blank-title">Ядро ещё не зарегистрировало модули</p>
                  <p className="kw-blank-text">
                    Манифесты подхватываются автоматически из src/modules/&lt;id&gt;/module.ts
                  </p>
                </div>
              ) : (
                <>
                  <header className="kw-detail-head">
                    <div className="kw-detail-title">
                      <h2>{selected.title}</h2>
                      <span className="kw-badge">{selected.kind}</span>
                      {selected.version ? (
                        <span className="kw-badge is-mono">v{selected.version}</span>
                      ) : null}
                      {selected.keepAlive ? <span className="kw-badge">keep-alive</span> : null}
                      {selected.eager ? <span className="kw-badge">eager</span> : null}
                      {!selected.enabled ? <span className="kw-badge is-warn">disabled</span> : null}
                    </div>
                    <p className="kw-detail-id">
                      {selected.id} · {selected.state} · refs {selected.refs}
                    </p>
                    {selected.description ? (
                      <p className="kw-detail-desc">{selected.description}</p>
                    ) : null}
                  </header>

                  <div className="kw-actions">
                    <button
                      type="button"
                      className="kw-btn is-primary"
                      onClick={() =>
                        run("activate", () => kernel.acquire(selected.id, "ui:kernel"))
                      }
                      disabled={!selected.enabled || selected.state === "active" || pending !== null}
                      title="Загрузить код и выполнить activate()"
                    >
                      {pending === "activate" ? (
                        <Loader2 className="kw-spin" aria-hidden />
                      ) : (
                        <Play aria-hidden />
                      )}
                      <span>Activate</span>
                    </button>
                    <button
                      type="button"
                      className="kw-btn"
                      onClick={() => kernel.release(selected.id)}
                      disabled={selected.refs === 0 || isKernelPanel}
                      title={
                        isKernelPanel
                          ? "Панель сама держит этот модуль активным"
                          : "Снять один refcount; на нуле модуль выгружается"
                      }
                    >
                      <Square aria-hidden />
                      <span>Release</span>
                    </button>
                    <button
                      type="button"
                      className="kw-btn"
                      onClick={() => run("reload", () => kernel.reload(selected.id))}
                      disabled={!selected.enabled || pending !== null}
                      title="Dispose + повторный динамический import"
                    >
                      {pending === "reload" ? (
                        <Loader2 className="kw-spin" aria-hidden />
                      ) : (
                        <RotateCcw aria-hidden />
                      )}
                      <span>Reload</span>
                    </button>
                    <button
                      type="button"
                      className="kw-btn is-danger"
                      onClick={() => run("dispose", () => kernel.disposeModule(selected.id))}
                      disabled={
                        !selected.enabled ||
                        selected.state === "disposed" ||
                        pending !== null ||
                        isKernelPanel
                      }
                      title={
                        isKernelPanel
                          ? "Панель нельзя выгрузить изнутри себя"
                          : "Выполнить dispose() и освободить ресурсы"
                      }
                    >
                      <Trash2 aria-hidden />
                      <span>Dispose</span>
                    </button>
                    <span className="kw-actions-spacer" />
                    <button
                      type="button"
                      className="kw-btn"
                      onClick={() =>
                        run("toggle", () => kernel.setEnabled(selected.id, !selected.enabled))
                      }
                      disabled={selected.essential || pending !== null}
                      title={
                        selected.essential
                          ? "Системный модуль нельзя отключить"
                          : selected.enabled
                            ? "Отключить модуль и сохранить выбор"
                            : "Включить модуль"
                      }
                    >
                      <Power aria-hidden />
                      <span>{selected.enabled ? "Disable" : "Enable"}</span>
                    </button>
                  </div>

                  {actionError ? (
                    <p className="kw-alert" role="alert">
                      {actionError}
                    </p>
                  ) : null}

                  {selected.error ? (
                    <div className="kw-fault" role="alert">
                      <AlertTriangle aria-hidden />
                      <span className="kw-fault-text">
                        <strong>{selected.error.code}</strong> · {selected.error.phase} ·{" "}
                        {formatTime(selected.error.at)}
                        <br />
                        {selected.error.message}
                      </span>
                    </div>
                  ) : null}

                  <div className="kw-stats">
                    <Stat label="load" value={formatMs(selected.loadMs)} />
                    <Stat label="activate" value={formatMs(selected.activateMs)} />
                    <Stat label="refs" value={selected.refs} />
                    <Stat label="UI" value={selected.viewLoaded ? "loaded" : selected.hasView ? "lazy" : "—"} />
                  </div>

                  <Section
                    title="Зависимости"
                    aside={`${selected.dependencies.length} required · ${selected.optionalDependencies.length} optional`}
                  >
                    {selected.dependencies.length === 0 &&
                    selected.optionalDependencies.length === 0 ? (
                      <p className="kw-muted">Модуль ни от чего не зависит — ядро активирует его автономно.</p>
                    ) : (
                      <div className="kw-chips">
                        {selected.dependencies.map((dependency) => {
                          const record = modules.find((module) => module.id === dependency);
                          return (
                            <button
                              key={`req:${dependency}`}
                              type="button"
                              className="kw-chip"
                              onClick={() => setSelectedId(dependency)}
                              title={record ? `required · ${record.state}` : "модуль не зарегистрирован"}
                            >
                              <StateDot
                                state={record?.state ?? "failed"}
                                enabled={record?.enabled ?? false}
                              />
                              <span>{dependency}</span>
                              <span className="kw-chip-tag">required</span>
                            </button>
                          );
                        })}
                        {selected.optionalDependencies.map((dependency) => {
                          const record = modules.find((module) => module.id === dependency);
                          return (
                            <button
                              key={`opt:${dependency}`}
                              type="button"
                              className="kw-chip is-optional"
                              onClick={() => setSelectedId(dependency)}
                              title="optional: активируется, если доступен"
                            >
                              <StateDot
                                state={record?.state ?? "registered"}
                                enabled={record?.enabled ?? false}
                              />
                              <span>{dependency}</span>
                              <span className="kw-chip-tag">optional</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </Section>

                  <Section
                    title="Capabilities"
                    aside={`${ownedCapabilities.length} provided · ${selected.consumes.length} consumed`}
                  >
                    {ownedCapabilities.length === 0 && selected.consumes.length === 0 ? (
                      <p className="kw-muted">Модуль не публикует и не требует capability.</p>
                    ) : (
                      <div className="kw-chips">
                        {ownedCapabilities.map((capability) => (
                          <span key={`own:${capability.name}`} className="kw-chip is-static">
                            <Layers aria-hidden />
                            <span>{capability.name}</span>
                            <span className="kw-chip-tag">provided</span>
                          </span>
                        ))}
                        {selected.consumes.map((name) => (
                          <span
                            key={`use:${name}`}
                            className={`kw-chip is-static${globalCapabilities.has(name) ? "" : " is-missing"}`}
                            title={
                              globalCapabilities.has(name)
                                ? `provided by ${globalCapabilities.get(name)}`
                                : "capability не предоставлена"
                            }
                          >
                            <Layers aria-hidden />
                            <span>{name}</span>
                            <span className="kw-chip-tag">
                              {globalCapabilities.has(name) ? "ready" : "missing"}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </Section>

                  <Section
                    title="Изоляция"
                    aside={isolate.supported ? "worker pool" : "main thread fallback"}
                  >
                    <div className="kw-iso">
                      <div className="kw-iso-stats">
                        <Stat label="workers" value={`${isolate.workers}/${isolate.concurrency}`} />
                        <Stat label="busy" value={isolate.busy} />
                        <Stat label="queue" value={isolate.queued} />
                        <Stat label="avg" value={formatMs(isolate.avgMs)} />
                      </div>
                      <div className="kw-iso-actions">
                        <button
                          type="button"
                          className="kw-btn"
                          onClick={() => void analyzeLog()}
                          disabled={snapshot.log.length === 0}
                          title="Прогнать агрегацию журнала в worker'е"
                        >
                          <Play aria-hidden />
                          <span>Analyze log</span>
                        </button>
                        <span className="kw-mono-note">
                          {isolate.lastTask
                            ? `${isolate.lastTask} · ${formatMs(isolate.lastMs)}`
                            : "задач ещё не было"}
                          {analysisMs != null ? ` · round-trip ${analysisMs} ms` : ""}
                        </span>
                      </div>
                      {analysisError ? (
                        <p className="kw-alert" role="alert">
                          {analysisError}
                        </p>
                      ) : null}
                      {analysis ? (
                        <div className="kw-hist">
                          <div className="kw-hist-head">
                            <span>{analysis.total} записей</span>
                            <span>{formatMs(analysis.spanMs)} окно</span>
                            <span>avg {formatMs(analysis.avgMs)}</span>
                          </div>
                          {analysis.buckets.map((bucket) => (
                            <div className="kw-hist-row" key={`${bucket.from}-${bucket.to}`}>
                              <span className="kw-hist-label">
                                {bucket.from}–{bucket.to}
                              </span>
                              <span className="kw-hist-track">
                                <span
                                  className="kw-hist-fill"
                                  style={{
                                    width: `${maxBucket > 0 ? Math.round((bucket.count / maxBucket) * 100) : 0}%`,
                                  }}
                                />
                              </span>
                              <span className="kw-hist-count">{bucket.count}</span>
                            </div>
                          ))}
                          {analysis.slowest.length > 0 ? (
                            <div className="kw-hist-slowest">
                              {analysis.slowest.map((item) => (
                                <span key={`${item.moduleId}:${item.event}:${item.ms}`}>
                                  {item.moduleId}/{item.event} — {formatMs(item.ms)}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <p className="kw-muted">
                          Задачи: {kernel.isolate.tasks().join(", ") || "не найдены"}
                        </p>
                      )}
                    </div>
                  </Section>

                  <Section
                    title="Журнал"
                    aside={
                      <span className="kw-scope" role="group" aria-label="Область журнала">
                        <button
                          type="button"
                          className={logScope === "all" ? "is-active" : ""}
                          onClick={() => setLogScope("all")}
                        >
                          все
                        </button>
                        <button
                          type="button"
                          className={logScope === "selected" ? "is-active" : ""}
                          onClick={() => setLogScope("selected")}
                        >
                          модуль
                        </button>
                      </span>
                    }
                  >
                    {logEntries.length === 0 ? (
                      <p className="kw-muted">Журнал пуст.</p>
                    ) : (
                      <ol className="kw-log">
                        {logEntries.map((entry, index) => (
                          <li key={`${entry.at}:${entry.moduleId}:${entry.event}:${index}`}>
                            <span className="kw-log-time">{formatTime(entry.at)}</span>
                            <span className="kw-log-module">{entry.moduleId}</span>
                            <span className="kw-log-event">{entry.event}</span>
                            <span className="kw-log-detail">
                              {entry.ms != null ? `${Math.round(entry.ms)}ms` : entry.detail ?? ""}
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                    {snapshot.faults.length > 0 ? (
                      <div className="kw-fault-list">
                        <span className="kw-fault-list-title">
                          <Activity aria-hidden /> последние ошибки
                        </span>
                        {snapshot.faults.slice(0, 4).map((fault, index) => (
                          <span className="kw-fault-list-row" key={`${fault.at}:${fault.moduleId}:${index}`}>
                            {formatTime(fault.at)} · {fault.moduleId} · {fault.code}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </Section>
                </>
              )}
            </div>
          </ChatMonoScroll>
        </section>
      </div>
    </div>
  );
};

export default KernelWorkspace;
