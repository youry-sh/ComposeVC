import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  FileCode2,
  FilePlus2,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { CliAgentIcon } from "./CliAgentIcon";

export interface CliConfigFileItem {
  path: string;
  name: string;
  exists: boolean;
  size: number;
  mtimeMs: number;
  format: string;
  defaultTemplate: string;
}

export interface CliConfigAgentItem {
  id: string;
  name: string;
  accent: string;
  runCmd: string;
  installed: boolean;
  hasExistingConfig: boolean;
  files: CliConfigFileItem[];
}

interface Props {
  open: boolean;
  initialAgentId?: string | null;
  onClose: () => void;
}

type SaveState = "idle" | "saving" | "saved" | "invalid-json" | "error";

export const CliConfigEditorModal: React.FC<Props> = ({
  open,
  initialAgentId = null,
  onClose,
}) => {
  const [items, setItems] = useState<CliConfigAgentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  const [selectedFilePath, setSelectedFilePath] = useState<string>("");
  const [fileExists, setFileExists] = useState(false);
  const [fileFormat, setFileFormat] = useState("json");
  const [content, setContent] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState("");

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activePathRef = useRef<string>("");

  const openFile = useCallback(async (file: CliConfigFileItem) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSelectedFilePath(file.path);
    activePathRef.current = file.path;
    setFileFormat(file.format);
    setSaveState("idle");
    setSaveError("");

    const res = await window.lopster?.cliFastConfigRead?.(file.path);
    if (activePathRef.current !== file.path) return;
    if (res?.ok) {
      setFileExists(Boolean(res.exists));
      setContent(res.exists ? res.content ?? "" : file.defaultTemplate || "{}\n");
    } else {
      setFileExists(false);
      setContent("");
      setSaveState("error");
      setSaveError(res?.error || "Не удалось прочитать файл");
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.lopster?.cliFastConfigsScanAll?.();
      if (!res?.ok || !Array.isArray(res.items)) return;
      setItems(res.items);

      const targetAgent =
        (initialAgentId && res.items.find((a) => a.id === initialAgentId)) ||
        res.items.find((a) => a.installed && a.hasExistingConfig) ||
        res.items.find((a) => a.installed) ||
        res.items[0];

      if (targetAgent) {
        if (initialAgentId && !targetAgent.installed && !targetAgent.hasExistingConfig) {
          setShowAll(true);
        }
        setSelectedAgentId(targetAgent.id);
        const firstFile =
          targetAgent.files.find((f) => f.exists) || targetAgent.files[0];
        if (firstFile) {
          await openFile(firstFile);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [initialAgentId, openFile]);

  useEffect(() => {
    if (!open) return;
    void loadAll();
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [open, loadAll]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const persistNow = useCallback(
    async (targetPath: string, nextText: string, format: string) => {
      if (!targetPath) return;
      if (format === "json") {
        try {
          JSON.parse(nextText);
        } catch (err) {
          setSaveState("invalid-json");
          setSaveError(err instanceof Error ? err.message : "Ошибка JSON");
          return;
        }
      }

      setSaveState("saving");
      setSaveError("");
      const res = await window.lopster?.cliFastConfigWrite?.(targetPath, nextText);
      if (activePathRef.current !== targetPath) return;
      if (res?.ok) {
        setFileExists(true);
        setSaveState("saved");
        setItems((prev) =>
          prev.map((ag) => ({
            ...ag,
            hasExistingConfig:
              ag.hasExistingConfig || ag.files.some((f) => f.path === targetPath),
            files: ag.files.map((f) =>
              f.path === targetPath ? { ...f, exists: true, size: res.size ?? f.size } : f
            ),
          }))
        );
      } else {
        setSaveState("error");
        setSaveError(res?.error || "Ошибка записи");
      }
    },
    []
  );

  const handleEditorChange = (nextText: string) => {
    setContent(nextText);
    if (!fileExists || !selectedFilePath) return;

    if (fileFormat === "json") {
      try {
        JSON.parse(nextText);
      } catch (err) {
        setSaveState("invalid-json");
        setSaveError(err instanceof Error ? err.message : "Ошибка синтаксиса JSON");
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        return;
      }
    }

    setSaveState("saving");
    setSaveError("");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const targetPath = selectedFilePath;
    const fmt = fileFormat;
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void persistNow(targetPath, nextText, fmt);
    }, 500);
  };

  const handleCreateFile = async () => {
    if (!selectedFilePath) return;
    await persistNow(selectedFilePath, content || "{}\n", fileFormat);
  };

  const handleFormatJson = () => {
    if (fileFormat !== "json") return;
    try {
      const formatted = JSON.stringify(JSON.parse(content), null, 2) + "\n";
      setContent(formatted);
      if (fileExists) {
        void persistNow(selectedFilePath, formatted, "json");
      } else {
        setSaveState("idle");
        setSaveError("");
      }
    } catch (err) {
      setSaveState("invalid-json");
      setSaveError(err instanceof Error ? err.message : "Невалидный JSON");
    }
  };

  const filteredAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((a) => {
      if (!showAll && !a.installed && !a.hasExistingConfig && a.id !== initialAgentId) {
        return false;
      }
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.runCmd.toLowerCase().includes(q) ||
        a.files.some((f) => f.name.toLowerCase().includes(q))
      );
    });
  }, [items, search, showAll, initialAgentId]);

  const activeAgent = useMemo(
    () => items.find((a) => a.id === selectedAgentId) || null,
    [items, selectedAgentId]
  );

  const lineCount = useMemo(() => Math.max(1, content.split("\n").length), [content]);

  if (!open) return null;

  return (
    <div
      className="cf-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cf-cfg-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cf-cfg-modal">
        <header className="cf-modal-head">
          <div className="flex items-center gap-2.5">
            {activeAgent && (
              <CliAgentIcon
                id={activeAgent.id}
                name={activeAgent.name}
                accent={activeAgent.accent}
              />
            )}
            <div>
              <h2 id="cf-cfg-title" className="cf-modal-title">
                {activeAgent ? `${activeAgent.name} — Конфигурация` : "Конфигурация CLI"}
              </h2>
              <p className="cf-modal-sub">
                Автопоиск конфигов установленных CLI · изменения сохраняются автоматически
              </p>
            </div>
          </div>

          <div className="cf-modal-head-right">
            <button
              type="button"
              className="cf-btn"
              disabled={loading}
              onClick={() => void loadAll()}
              title="Пересканировать конфиги"
            >
              <RefreshCw className={`w-3.5 h-3.5${loading ? " animate-spin" : ""}`} />
              <span>Обновить</span>
            </button>
            <button
              type="button"
              className="cf-modal-close"
              onClick={onClose}
              aria-label="Закрыть"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div className="cf-cfg-body">
          {/* Left sidebar: installed CLIs and their config files */}
          <aside className="cf-cfg-sidebar">
            <div className="cf-cfg-side-top">
              <div className="cf-search-box" style={{ minWidth: 0, width: "100%" }}>
                <Search className="w-3.5 h-3.5 opacity-50" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Найти CLI или файл..."
                  className="cf-search-input"
                />
              </div>
              <button
                type="button"
                className={`cf-cfg-scope-btn${showAll ? " is-active" : ""}`}
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll ? "Показаны все 36 CLI" : "Только установленные / с конфигом"}
              </button>
            </div>

            <div className="cf-cfg-list">
              {filteredAgents.length === 0 ? (
                <div className="cf-cfg-empty-side">
                  Нет установленных CLI с конфигами. Нажмите кнопку выше, чтобы показать все 36 CLI.
                </div>
              ) : (
                filteredAgents.map((ag) => {
                  const isAgSelected = ag.id === selectedAgentId;
                  return (
                    <div key={ag.id} className="cf-cfg-group">
                      <button
                        type="button"
                        className={`cf-cfg-agent-btn${isAgSelected ? " is-active" : ""}`}
                        onClick={() => {
                          setSelectedAgentId(ag.id);
                          const f = ag.files.find((x) => x.exists) || ag.files[0];
                          if (f) void openFile(f);
                        }}
                      >
                        <CliAgentIcon id={ag.id} name={ag.name} accent={ag.accent} />
                        <div className="min-w-0 flex-1 text-left">
                          <div className="cf-cfg-agent-name">{ag.name}</div>
                          <div className="cf-cfg-agent-meta">
                            {ag.installed ? "Установлен" : "Не установлен"} · {ag.files.filter((f) => f.exists).length} файл(ов)
                          </div>
                        </div>
                      </button>

                      {isAgSelected && (
                        <div className="cf-cfg-files">
                          {ag.files.map((f) => {
                            const isFileActive = f.path === selectedFilePath;
                            return (
                              <button
                                key={f.path}
                                type="button"
                                className={`cf-cfg-file-btn${isFileActive ? " is-active" : ""}${f.exists ? "" : " is-missing"}`}
                                title={f.path}
                                onClick={() => void openFile(f)}
                              >
                                <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                <span className="truncate">{f.name}</span>
                                <span className={`cf-cfg-dot${f.exists ? " is-exists" : ""}`} />
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right: Black code editor with autosave */}
          <section className="cf-cfg-editor-wrap">
            {selectedFilePath ? (
              <>
                <div className="cf-cfg-toolbar">
                  <div className="cf-cfg-path" title={selectedFilePath}>
                    <span className="cf-cfg-fmt">{fileFormat.toUpperCase()}</span>
                    <span className="truncate">{selectedFilePath}</span>
                  </div>

                  <div className="cf-cfg-actions">
                    {saveState === "saving" && (
                      <span className="cf-cfg-status">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Сохраняю...
                      </span>
                    )}
                    {saveState === "saved" && (
                      <span className="cf-cfg-status is-ok">
                        <Check className="w-3 h-3" />
                        Сохранено
                      </span>
                    )}
                    {(saveState === "invalid-json" || saveState === "error") && (
                      <span className="cf-cfg-status is-warn" title={saveError}>
                        <AlertTriangle className="w-3 h-3" />
                        {saveState === "invalid-json" ? "Ошибка JSON" : "Ошибка"}
                      </span>
                    )}

                    {fileFormat === "json" && (
                      <button
                        type="button"
                        className="cf-btn cf-btn-xs"
                        onClick={handleFormatJson}
                        title="Красиво отформатировать JSON"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Формат</span>
                      </button>
                    )}

                    {!fileExists && (
                      <button
                        type="button"
                        className="cf-btn cf-btn-xs is-primary"
                        onClick={() => void handleCreateFile()}
                      >
                        <FilePlus2 className="w-3 h-3" />
                        <span>Создать файл</span>
                      </button>
                    )}
                  </div>
                </div>

                {!fileExists && (
                  <div className="cf-cfg-banner">
                    Файл конфигурации ещё не создан на диске. Нажмите <strong>Создать файл</strong>, чтобы сохранить шаблон и включить автосохранение.
                  </div>
                )}

                {saveState === "invalid-json" && saveError && (
                  <div className="cf-cfg-error-bar">{saveError}</div>
                )}

                <div className="cf-cfg-code-box">
                  <div ref={gutterRef} className="cf-cfg-gutter" aria-hidden="true">
                    {Array.from({ length: lineCount }, (_, idx) => (
                      <div key={idx} className="cf-cfg-ln">
                        {idx + 1}
                      </div>
                    ))}
                  </div>
                  <textarea
                    ref={textareaRef}
                    value={content}
                    spellCheck={false}
                    onChange={(e) => handleEditorChange(e.target.value)}
                    onScroll={(e) => {
                      if (gutterRef.current) {
                        gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                      }
                    }}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.code === "KeyS") {
                        e.preventDefault();
                        void persistNow(selectedFilePath, content, fileFormat);
                        return;
                      }
                      if (e.key === "Tab") {
                        e.preventDefault();
                        const el = e.currentTarget;
                        const start = el.selectionStart;
                        const end = el.selectionEnd;
                        const next = content.slice(0, start) + "  " + content.slice(end);
                        handleEditorChange(next);
                        requestAnimationFrame(() => {
                          if (textareaRef.current) {
                            textareaRef.current.selectionStart = start + 2;
                            textareaRef.current.selectionEnd = start + 2;
                          }
                        });
                      }
                    }}
                    className="cf-cfg-textarea"
                  />
                </div>
              </>
            ) : (
              <div className="cf-cfg-empty-main">
                Выберите CLI-агента слева, чтобы открыть и редактировать его конфигурацию.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
