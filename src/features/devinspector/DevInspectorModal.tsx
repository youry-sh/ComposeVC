import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Crosshair,
  FileCode2,
  FilePlus2,
  FileX2,
  FolderTree,
  Loader2,
  MousePointerClick,
  Pencil,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import type { ChatMonoScrollHandle } from "../chat/ui/ChatMonoScroll";
import ModelPicker from "../chat/ui/ModelPicker";
import type { ProviderConfig } from "../../types";
import type {
  DevInspectElement,
  DevInspectSettings,
  DevInspectSkillBody,
} from "./types";
import {
  jobsForElement,
  startDevInspectJob,
  stopDevInspectJob,
  useDevInspectJobs,
  type DevInspectTurn,
} from "./runStore";
import "./DevInspector.css";

type Turn = DevInspectTurn;

type Props = {
  element: DevInspectElement;
  screenshot: string;
  shotError: string;
  /** Ленивая загрузка конфига провайдеров — Web Engine не передаёт его пропсом. */
  providerConfig?: ProviderConfig;
  rootPath: string | null;
  labels: { selectModel: string; noModelsConfigured: string; searchModels: string; noModelsFound: string };
  /** `ide` — правим интерфейс ComposeVC, `web` — проект сайта (dev-ai в Web Engine). */
  target?: "ide" | "web";
  title?: string;
  onClose: () => void;
  onRepick?: () => void;
};

type SkillRow = { slug: string; name: string; description: string };

const TOOL_META: Array<{ name: string; label: string; icon: React.ReactNode }> = [
  { name: "read_file", label: "read", icon: <FileCode2 aria-hidden /> },
  { name: "list_dir", label: "list", icon: <FolderTree aria-hidden /> },
  { name: "edit_file", label: "edit", icon: <Pencil aria-hidden /> },
  { name: "create_file", label: "create", icon: <FilePlus2 aria-hidden /> },
  { name: "delete_file", label: "delete", icon: <FileX2 aria-hidden /> },
];

const TOOL_LABEL: Record<string, string> = {
  read_file: "read",
  list_dir: "list",
  edit_file: "edit",
  create_file: "create",
  delete_file: "delete",
};

const SUGGESTIONS = [
  "Сделай аккуратнее: выровняй отступы и размеры",
  "Добавь аккуратный hover и focus",
  "Приведи к стилю остальных контролов IDE",
];

const DevInspectorModal: React.FC<Props> = ({
  element,
  screenshot,
  shotError,
  providerConfig,
  rootPath,
  labels,
  target = "ide",
  title = "Dev Inspector",
  onClose,
  onRepick,
}) => {
  const [input, setInput] = useState("");
  const [config, setConfig] = useState<ProviderConfig | null>(providerConfig || null);
  const [settings, setSettings] = useState<DevInspectSettings>({ version: 1, modelId: "", skills: [], updatedAt: "" });
  const [chatModelId, setChatModelId] = useState(providerConfig?.selectedModelId || "");
  const [rootLabel, setRootLabel] = useState(element.rootLabel || "");
  const [rootPathResolved, setRootPathResolved] = useState(element.root || "");
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skillsQuery, setSkillsQuery] = useState("");
  const [modelOpen, setModelOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const threadRef = useRef<ChatMonoScrollHandle>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const skillBodies = useRef(new Map<string, string>());

  // Запуски живут в main и в runStore: закрытая модалка не останавливает работу.
  const store = useDevInspectJobs();
  const elementJobs = useMemo(
    () => jobsForElement(store.jobs, element.selector, target),
    [store.jobs, element.selector, target]
  );
  const turns = useMemo(() => elementJobs.flatMap((job) => job.turns), [elementJobs]);
  const runningJob = useMemo(
    () => [...elementJobs].reverse().find((job) => job.status === "running") || null,
    [elementJobs]
  );
  const running = runningJob !== null;
  const progressText = runningJob?.progressText || "";

  const effectiveModelId = settings.modelId || chatModelId || config?.selectedModelId || "";
  const selectedSkillSet = useMemo(() => new Set(settings.skills), [settings.skills]);

  useEffect(() => {
    if (config) return;
    let alive = true;
    (async () => {
      try {
        const loaded = await window.lopster?.readProviderConfig?.();
        if (alive && loaded) setConfig(loaded);
      } catch {
        /* без конфига модалка всё равно откроется, пикер будет пустым */
      }
    })();
    return () => {
      alive = false;
    };
  }, [config]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await window.lopster?.devInspectSettingsGet?.();
        if (!alive || !res?.ok) return;
        if (res.settings) setSettings(res.settings);
        if (res.chatModelId) setChatModelId(res.chatModelId);
        if (res.roots?.resolved) setRootPathResolved((prev) => prev || res.roots!.resolved);
      } catch {
        /* settings are optional — defaults are fine */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await window.lopster?.skillsList?.({});
        if (!alive || !res?.ok) return;
        const list = Array.isArray(res.skills) ? res.skills : [];
        setSkills(
          list
            .filter((item) => item && item.valid !== false && typeof item.slug === "string" && item.slug)
            .map((item) => ({
              slug: item.slug,
              name: item.name || item.slug,
              description: item.description || "",
            }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      } catch {
        /* an empty skill list simply hides the picker content */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    threadRef.current?.scrollToBottom({ smooth: true });
  }, [turns, running, progressText]);

  useEffect(() => {
    setRootLabel((prev) => prev || element.rootLabel || "");
  }, [element.rootLabel]);

  const persistSettings = useCallback((patch: Partial<DevInspectSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    void window.lopster?.devInspectSettingsSet?.(patch);
  }, []);

  const toggleSkill = (slug: string) => {
    const next = selectedSkillSet.has(slug)
      ? settings.skills.filter((item) => item !== slug)
      : [...settings.skills, slug].slice(0, 12);
    persistSettings({ skills: next });
  };

  const collectSkillBodies = async (): Promise<DevInspectSkillBody[]> => {
    const out: DevInspectSkillBody[] = [];
    for (const slug of settings.skills) {
      const cached = skillBodies.current.get(slug);
      if (cached) {
        const row = skills.find((item) => item.slug === slug);
        out.push({ slug, name: row?.name || slug, body: cached });
        continue;
      }
      try {
        const res = await window.lopster?.skillsGet?.(slug);
        const body = typeof res?.body === "string" ? res.body : typeof res?.markdown === "string" ? res.markdown : "";
        if (body) {
          skillBodies.current.set(slug, body);
          const row = skills.find((item) => item.slug === slug);
          out.push({ slug, name: row?.name || slug, body });
        }
      } catch {
        /* a broken skill must not block the request */
      }
    }
    return out;
  };

  const send = async (text: string) => {
    const instruction = text.trim();
    if (!instruction || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setInput("");
    const history = turns.map((turn) => ({ role: turn.role, content: turn.text }));
    try {
      const skillsPayload = await collectSkillBodies();
      // Запуск уходит в main и живёт сам по себе: закрытие модалки его не
      // останавливает, а прогресс копится в runStore (и в счётчиках панели).
      startDevInspectJob(
        {
          instruction,
          element,
          screenshotDataUrl: screenshot,
          modelId: effectiveModelId,
          skills: skillsPayload,
          history,
          rootPath,
          target,
        },
        { title: `${title} · ${element.selector}` }
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
      requestAnimationFrame(() => composerRef.current?.focus());
    }
  };

  const stop = () => {
    if (runningJob) void stopDevInspectJob(runningJob.id);
  };

  const filteredSkills = useMemo(() => {
    const query = skillsQuery.trim().toLowerCase();
    if (!query) return skills;
    return skills.filter((skill) => `${skill.name} ${skill.slug} ${skill.description}`.toLowerCase().includes(query));
  }, [skills, skillsQuery]);

  const railFiles = element.sourceHits.slice(0, 8);

  const renderTurn = (turn: Turn) => {
    if (turn.role === "user") {
      return (
        <div key={turn.id} className="devins-turn is-user">
          <div className="devins-bubble is-user">{turn.text}</div>
        </div>
      );
    }
    const open = expanded[turn.id] === true;
    const steps = turn.steps || [];
    const writes = steps.filter((step) => step.name !== "read_file");
    const broken = (turn.syntax || []).filter((item) => !item.ok);
    return (
      <div key={turn.id} className={`devins-turn is-assistant${turn.failed ? " is-failed" : ""}`}>
        <div className="devins-bubble is-assistant">
          <div className="devins-answer">
            <span className={`devins-answer-dot${turn.failed ? " is-failed" : ""}`} aria-hidden>
              {turn.failed ? <AlertTriangle aria-hidden /> : <Check aria-hidden />}
            </span>
            <span className="devins-answer-text">{turn.text}</span>
          </div>
          {(steps.length > 0 || broken.length > 0) && (
            <>
              <button
                type="button"
                className="devins-details-toggle"
                onClick={() => setExpanded((prev) => ({ ...prev, [turn.id]: !open }))}
              >
                <ChevronDown className={`devins-details-caret${open ? " is-open" : ""}`} aria-hidden />
                {writes.length ? `${writes.length} правк${writes.length === 1 ? "а" : "и"}` : `${steps.length} шаг(ов)`}
                {broken.length ? ` · синтаксис: ${broken.length} ошиб.` : steps.length ? " · синтаксис ок" : ""}
              </button>
              {open && (
                <div className="devins-steps">
                  {steps.map((step, index) => {
                    const meta = TOOL_META.find((item) => item.name === step.name);
                    return (
                      <div key={`${turn.id}-${index}`} className={`devins-step${step.ok ? "" : " is-error"}`}>
                        <span className="devins-step-ico" aria-hidden>
                          {meta?.icon ?? <FileCode2 aria-hidden />}
                        </span>
                        <span className="devins-step-name">{TOOL_LABEL[step.name] || step.name}</span>
                        <span className="devins-step-path" title={step.path}>
                          {step.path || "—"}
                        </span>
                        <span className="devins-step-state">{step.ok ? "ok" : step.error || "ошибка"}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="devins-scrim" data-devinspect-ui="1" onMouseDown={onClose}>
      <section
        className="devins-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Dev Inspector"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="devins-head">
          <span className="devins-badge" aria-hidden>
            <MousePointerClick />
          </span>
          <div className="devins-head-text">
            <div className="devins-title">
              {title}
              <span className="devins-model-tag">{effectiveModelId ? effectiveModelId : "модель чата"}</span>
            </div>
            <div className="devins-sub" title={element.pageUrl || element.selector}>
              {element.pageUrl ? `${element.pageUrl} · ${element.selector}` : element.selector}
            </div>
          </div>
          <div className="devins-head-actions">
            {onRepick ? (
              <button type="button" className="devins-ghost" onClick={onRepick} title="Выбрать другой элемент">
                <Crosshair aria-hidden />
                другой элемент
              </button>
            ) : null}
            <button type="button" className="devins-icon-btn" onClick={onClose} aria-label="Закрыть">
              <X aria-hidden />
            </button>
          </div>
        </header>

        <div className="devins-body">
          <aside className="devins-rail">
            <div className="devins-shot">
              {screenshot ? (
                <img src={screenshot} alt={`Скриншот ${element.selector}`} />
              ) : (
                <span className="devins-shot-empty">{shotError || "нет скриншота"}</span>
              )}
            </div>

            <div className="devins-meta">
              <div className="devins-meta-row">
                <span>тег</span>
                <b>{`<${element.tag}>`}</b>
              </div>
              {element.componentChain.length > 0 && (
                <div className="devins-meta-row">
                  <span>компонент</span>
                  <b title={element.componentChain.join(" ← ")}>{element.componentChain[0]}</b>
                </div>
              )}
              <div className="devins-meta-row">
                <span>проект</span>
                <b title={rootPathResolved}>{rootLabel || "—"}</b>
              </div>
            </div>

            {element.classes.length > 0 && (
              <div className="devins-chips">
                {element.classes.slice(0, 8).map((name) => (
                  <span key={name} className="devins-chip">
                    .{name}
                  </span>
                ))}
              </div>
            )}

            <div className="devins-rail-title">Инструменты</div>
            <div className="devins-tools">
              {TOOL_META.map((tool) => (
                <span key={tool.name} className="devins-tool" title={tool.name}>
                  {tool.icon}
                  {tool.label}
                </span>
              ))}
            </div>

            <div className="devins-rail-title">Файлы</div>
            <ChatMonoScroll className="devins-files">
              {railFiles.length === 0 ? (
                <div className="devins-files-empty">исходники не найдены</div>
              ) : (
                railFiles.map((hit, index) => (
                  <div key={`${hit.file}-${hit.line}-${index}`} className="devins-file" title={`${hit.file}:${hit.line}`}>
                    <span className="devins-file-path">{hit.file}</span>
                    <span className="devins-file-line">:{hit.line}</span>
                    <span className="devins-file-preview">{hit.preview}</span>
                  </div>
                ))
              )}
            </ChatMonoScroll>
          </aside>

          <div className="devins-main">
            <ChatMonoScroll className="devins-thread" ref={threadRef} showScrollToBottom scrollToBottomLabel="Вниз">
              {turns.length === 0 ? (
                <div className="devins-empty">
                  <div className="devins-empty-title">Что поменять у этого элемента?</div>
                  <div className="devins-empty-hint">
                    Приложены скриншот именно этого элемента, его стили, CSS-правила и файлы. Правка проверяется
                    только на синтаксис — без сборки и тестов. Правый клик по любому элементу (в том числе внутри
                    модалок) сразу открывает этот инспектор.
                  </div>
                  <div className="devins-suggestions">
                    {SUGGESTIONS.map((text) => (
                      <button
                        key={text}
                        type="button"
                        className="devins-suggestion"
                        onClick={() => void send(text)}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                turns.map(renderTurn)
              )}
              {runningJob && (
                <div className="devins-turn is-assistant">
                  <div className="devins-bubble is-assistant is-working">
                    <div className="devins-work-head">
                      <span className="devins-working-dots" aria-hidden>
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className="devins-work-title">
                        {runningJob.step ? `думаю · шаг ${runningJob.step}` : "думаю"}
                      </span>
                      {(() => {
                        const now = runningJob.progressText.replace(/^шаг \d+ · /, "").trim();
                        const isStepOnly = /^шаг \d+$/.test(runningJob.progressText.trim());
                        return now && !isStepOnly ? (
                          <span className="devins-work-now" title={runningJob.progressText}>
                            {now}
                          </span>
                        ) : null;
                      })()}
                    </div>

                    {runningJob.liveSteps.length > 0 && (
                      <div className="devins-work-steps">
                        {runningJob.liveSteps.map((step) => {
                          const meta = TOOL_META.find((item) => item.name === step.name);
                          return (
                            <div key={step.id} className={`devins-work-step${step.ok ? "" : " is-error"}`}>
                              <span className="devins-work-step-ico" aria-hidden>
                                {meta?.icon ?? <FileCode2 aria-hidden />}
                              </span>
                              <span className="devins-work-step-name">{meta?.label ?? step.name}</span>
                              <span className="devins-work-step-path" title={step.path}>
                                {step.path || "—"}
                              </span>
                              <span className="devins-work-step-state">
                                {step.ok ? "ok" : step.error || "ошибка"}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="devins-work-bar" aria-hidden />
                  </div>
                </div>
              )}
            </ChatMonoScroll>

            <div className="devins-composer">
              <textarea
                ref={composerRef}
                className="devins-input"
                value={input}
                rows={2}
                placeholder="Опишите, что поменять — стиль, отступы, размер, hover…"
                spellCheck={false}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send(input);
                  }
                }}
              />
              <div className="devins-composer-row">
                <div className="devins-model">
                  <ModelPicker
                    open={modelOpen}
                    onOpenChange={setModelOpen}
                    providers={config?.providers || []}
                    models={config?.models || []}
                    selectedModelId={effectiveModelId}
                    onSelectModel={(modelId) => persistSettings({ modelId })}
                    labels={labels}
                  />
                  {settings.modelId ? (
                    <button
                      type="button"
                      className="devins-mini-btn"
                      title="Сбросить на модель чата"
                      onClick={() => persistSettings({ modelId: "" })}
                    >
                      <RotateCcw aria-hidden />
                    </button>
                  ) : null}
                </div>

                <div className="devins-skills-wrap">
                  <button
                    type="button"
                    className={`devins-mini-btn is-skills${skillsOpen ? " is-open" : ""}`}
                    onClick={() => setSkillsOpen((open) => !open)}
                    title="Подключить скиллы к этому запросу"
                  >
                    <BookOpen aria-hidden />
                    skills
                    {settings.skills.length > 0 && <span className="devins-count">{settings.skills.length}</span>}
                  </button>
                  {skillsOpen && (
                    <div className="devins-skills-pop">
                      <div className="devins-skills-head">
                        <span>Скиллы для инспектора</span>
                        <button type="button" className="devins-icon-btn" onClick={() => setSkillsOpen(false)}>
                          <X aria-hidden />
                        </button>
                      </div>
                      <input
                        className="devins-skills-search"
                        value={skillsQuery}
                        onChange={(event) => setSkillsQuery(event.target.value)}
                        placeholder="поиск скилла…"
                        spellCheck={false}
                      />
                      <ChatMonoScroll className="devins-skills-list">
                        {filteredSkills.length === 0 ? (
                          <div className="devins-files-empty">нет скиллов</div>
                        ) : (
                          filteredSkills.map((skill) => {
                            const checked = selectedSkillSet.has(skill.slug);
                            return (
                              <label key={skill.slug} className={`devins-skill${checked ? " is-checked" : ""}`}>
                                <input type="checkbox" checked={checked} onChange={() => toggleSkill(skill.slug)} />
                                <span className="devins-skill-check" aria-hidden>
                                  {checked ? <Check /> : null}
                                </span>
                                <span className="devins-skill-text">
                                  <span className="devins-skill-name">{skill.name}</span>
                                  {skill.description && (
                                    <span className="devins-skill-desc">{skill.description}</span>
                                  )}
                                </span>
                              </label>
                            );
                          })
                        )}
                      </ChatMonoScroll>
                    </div>
                  )}
                </div>

                {running ? (
                  <button type="button" className="devins-send is-stop" onClick={stop} title="Остановить текущий запуск">
                    <Square aria-hidden />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="devins-send"
                  onClick={() => void send(input)}
                  disabled={!input.trim()}
                  title={running ? "Отправить ещё один запуск (Enter)" : "Отправить (Enter)"}
                >
                  {sending ? <Loader2 aria-hidden /> : <ArrowUp aria-hidden />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default DevInspectorModal;
