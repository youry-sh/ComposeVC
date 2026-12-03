import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  FileText,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import ChatMonoScroll, { type ChatMonoScrollHandle } from "../chat/ui/ChatMonoScroll";
import "./PromptsModal.css";

type Prompt = {
  id: string;
  title: string;
  text: string;
  createdAt: number;
  updatedAt: number;
};

type SortMode = "recent" | "title";

/** Same button paint as the other overlays: hairline + theme-soft / theme-primary. */
const quietBtn =
  "ide-quiet-btn inline-flex h-7 items-center justify-center gap-1.5 px-2.5 text-[11px] theme-soft disabled:opacity-40";
const primaryBtn =
  "ide-primary-btn inline-flex h-7 items-center justify-center gap-1.5 px-2.5 text-[11px] ui-btn-primary disabled:opacity-40";

type ConfirmState = {
  message: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => void;
};

interface PromptsWorkspaceProps {
  /** False while the overlay is closed (mounted but hidden): no focus steal, no hotkeys. */
  active?: boolean;
}

/** Время для сегодняшних промтов, дата для остальных — без тяжёлых date-библиотек. */
const whenLabel = (ts: number): string => {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  return sameDay
    ? date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" });
};

/**
 * Prompts library — the body of the Prompts overlay window.
 *
 * Left: searchable list of saved prompts (search by title AND text, sort by
 * «Новые» / «А–Я»). Right: the selected prompt's editor (title + full text)
 * with save / new / copy / delete. Both panes scroll through ChatMonoScroll;
 * everything is persisted as a single JSON file under Electron userData
 * through narrow IPC endpoints.
 */
const PromptsWorkspace: React.FC<PromptsWorkspaceProps> = ({ active = true }) => {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  /** Corrupt JSON / storage failure → read-only error state, edits blocked. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [sort, setSort] = useState<SortMode>("recent");
  /** Inline confirmation (draft discard / delete) — no native confirm inside a modal. */
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textScrollRef = useRef<ChatMonoScrollHandle>(null);
  const flashTimer = useRef<number | null>(null);

  const clearFlash = useCallback(() => {
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => {
      setSavedFlash(false);
      setCopiedFlash(false);
    }, 1800);
  }, []);

  // Closing the modal unmounts nothing (draft is kept), but the shell can still
  // go away — never leave the flash timer running against a dead component.
  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    []
  );

  const loadPrompts = useCallback(async () => {
    try {
      const result = await window.lopster?.promptsList?.();
      if (!result || !Array.isArray(result.prompts)) {
        throw new Error("Хранилище промтов недоступно.");
      }
      if (result.error) {
        setLoadError(result.error);
        return null;
      }
      setPrompts(result.prompts);
      setLoadError(null);
      return result.prompts;
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : String(cause));
      return null;
    }
  }, []);

  const openPrompt = useCallback((prompt: Prompt) => {
    setSelectedId(prompt.id);
    setTitle(prompt.title);
    setText(prompt.text);
    setDirty(false);
    setSaveError(null);
    setLoadError(null);
  }, []);

  const resetEditor = useCallback(() => {
    setSelectedId(null);
    setTitle("");
    setText("");
    setDirty(false);
    setSaveError(null);
  }, []);

  /**
   * Ask before dropping an unsaved draft. A clean editor runs the action at
   * once; a dirty one gets an inline confirmation bar instead of window.confirm.
   */
  const askDiscard = useCallback(
    (run: () => void) => {
      if (!dirty) {
        run();
        return;
      }
      setConfirm({
        message: "В черновике есть несохранённые изменения — они будут потеряны.",
        confirmLabel: "Сбросить и продолжить",
        run,
      });
    },
    [dirty]
  );

  const handleSelect = useCallback(
    (prompt: Prompt) => {
      if (selectedId === prompt.id) return;
      askDiscard(() => openPrompt(prompt));
    },
    [askDiscard, openPrompt, selectedId]
  );

  const handleNew = useCallback(() => {
    askDiscard(() => {
      resetEditor();
      window.setTimeout(() => titleRef.current?.focus(), 0);
    });
  }, [askDiscard, resetEditor]);

  const handleSave = useCallback(async () => {
    const cleanTitle = title.trim();
    const cleanText = text.replace(/\r\n?/g, "\n");
    if (!cleanTitle) {
      setSaveError("Заголовок промта не может быть пустым.");
      return;
    }
    if (!cleanText.trim()) {
      setSaveError("Текст промта не может быть пустым.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      if (selectedId) {
        const updated = await window.lopster?.promptsUpdate?.(selectedId, {
          title: cleanTitle,
          text: cleanText,
        });
        if (!updated) throw new Error("Промт не найден.");
        setPrompts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      } else {
        const created = await window.lopster?.promptsCreate?.({
          title: cleanTitle,
          text: cleanText,
        });
        if (!created) throw new Error("Не удалось создать промт.");
        setPrompts((prev) => [created, ...prev]);
        setSelectedId(created.id);
        setTitle(created.title);
        setText(created.text);
      }
      setDirty(false);
      setConfirm(null);
      setSavedFlash(true);
      clearFlash();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }, [title, text, selectedId, clearFlash]);

  const deleteSelected = useCallback(async () => {
    if (!selectedId) return;
    try {
      const result = await window.lopster?.promptsDelete?.(selectedId);
      if (!result?.deleted) throw new Error("Промт не найден.");
      setPrompts((prev) => prev.filter((p) => p.id !== selectedId));
      resetEditor();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [selectedId, resetEditor]);

  const handleDelete = useCallback(() => {
    if (!selectedId) return;
    setConfirm({
      message: "Удалить этот промт? Действие нельзя отменить.",
      confirmLabel: "Удалить",
      danger: true,
      run: () => {
        void deleteSelected();
      },
    });
  }, [deleteSelected, selectedId]);

  const runConfirm = () => {
    if (!confirm) return;
    const action = confirm.run;
    setConfirm(null);
    action();
  };

  const handleCopy = useCallback(async () => {
    if (!text.trim()) {
      setSaveError("Текст промта пуст.");
      return;
    }
    const result = await window.lopster?.webEngineCopyText?.(text);
    if (result?.ok) {
      setCopiedFlash(true);
      clearFlash();
    } else {
      setSaveError(result?.error || "Не удалось скопировать промт.");
    }
  }, [text, clearFlash]);

  // Opening the overlay puts the caret in the search field: type to filter, Esc to close.
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [active]);

  // Ctrl/Cmd+S saves without leaving the keyboard (only while the window is open).
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void handleSave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, handleSave]);

  // Initial load + live refresh from other windows (or the copy modal's writes).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const list = await loadPrompts();
      if (cancelled) return;
      setLoading(false);
      if (list && list.length) {
        // Same order the default «Новые» sort shows: newest draft on top.
        const newest = [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0];
        setSelectedId(newest.id);
        setTitle(newest.title);
        setText(newest.text);
      }
    })();
    const unsubscribe = window.lopster?.onPromptsChanged?.(() => {
      void loadPrompts();
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [loadPrompts]);

  // Track dirty state while typing.
  const onTitleChange = (value: string) => {
    setTitle(value);
    setDirty(true);
    setSavedFlash(false);
    setCopiedFlash(false);
  };
  const onTextChange = (value: string) => {
    setText(value);
    setDirty(true);
    setSavedFlash(false);
    setCopiedFlash(false);
  };

  // The prompt text grows with its content, so the ChatMonoScroll wrapper owns
  // the visible scrollbar instead of the field's native one.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const target = textScrollRef.current?.getViewport();
    if (!target || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(target);
    return () => observer.disconnect();
  }, [text]);

  const handleTextInput = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const el = event.target;
    // Typing at the end should keep the caret (and the growing text) in view.
    const typingAtEnd = el.selectionStart >= el.value.length - 1;
    onTextChange(el.value);
    if (!typingAtEnd) return;
    requestAnimationFrame(() => {
      const viewport = textScrollRef.current?.getViewport();
      if (viewport) viewport.scrollTop = viewport.scrollHeight;
    });
  };

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const base = query
      ? prompts.filter(
          (prompt) =>
            prompt.title.toLowerCase().includes(query) ||
            prompt.text.toLowerCase().includes(query)
        )
      : prompts;
    const ordered = [...base];
    if (sort === "title") {
      ordered.sort((a, b) => a.title.localeCompare(b.title, "ru", { sensitivity: "base" }));
    } else {
      ordered.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return ordered;
  }, [prompts, search, sort]);

  const selected = prompts.find((p) => p.id === selectedId) || null;

  return (
    <section className="pm-body">
      <aside className="pm-side">
        <header className="pm-side-head">
          <div className="pm-side-title">
            <span className="pm-kicker">Библиотека</span>
            <span className="pm-count">
              {filtered.length}
              {filtered.length !== prompts.length ? ` / ${prompts.length}` : ""}
            </span>
          </div>
          <button type="button" className="pm-new" onClick={handleNew} title="Новый промт">
            <Plus className="h-3.5 w-3.5" aria-hidden />
            <span>Новый</span>
          </button>
        </header>

        <label className="pm-search">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <input
            ref={searchRef}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Поиск по заголовку и тексту…"
            spellCheck={false}
            aria-label="Поиск промтов"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Очистить поиск"
              title="Очистить поиск"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          ) : null}
        </label>

        <div className="pm-seg" role="group" aria-label="Сортировка промтов">
          <button
            type="button"
            className={`pm-seg-btn${sort === "recent" ? " is-on" : ""}`}
            onClick={() => setSort("recent")}
            aria-pressed={sort === "recent"}
            title="Сначала недавно изменённые"
          >
            Новые
          </button>
          <button
            type="button"
            className={`pm-seg-btn${sort === "title" ? " is-on" : ""}`}
            onClick={() => setSort("title")}
            aria-pressed={sort === "title"}
            title="По алфавиту"
          >
            А–Я
          </button>
        </div>

        <ChatMonoScroll className="pm-list-scroll">
          <div className="pm-list">
            {loading && !prompts.length ? (
              <div className="pm-list-empty">Загрузка промтов…</div>
            ) : !filtered.length ? (
              <div className="pm-list-empty">
                {search
                  ? `По запросу «${search.trim()}» ничего не найдено`
                  : "Промтов пока нет — создайте первый"}
              </div>
            ) : (
              filtered.map((prompt) => (
                <button
                  type="button"
                  key={prompt.id}
                  className={`pm-item${selectedId === prompt.id ? " is-active" : ""}`}
                  onClick={() => handleSelect(prompt)}
                  title={prompt.title}
                >
                  <span className="pm-item-title">{prompt.title}</span>
                  <span className="pm-item-preview">{prompt.text}</span>
                  <span className="pm-item-meta">
                    <span>{prompt.text.length.toLocaleString("ru-RU")} симв.</span>
                    <span>{whenLabel(prompt.updatedAt)}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </ChatMonoScroll>
      </aside>

      <main className="pm-main">
        <header className="pm-main-head">
          <div className="pm-main-copy">
            <span className="pm-kicker">{selectedId ? "Промт" : "Черновик"}</span>
            <div className="pm-doc">
              <FileText className="h-3.5 w-3.5" aria-hidden />
              <span className="pm-doc-name">{selected ? selected.title : "новый промт"}</span>
              {dirty ? <em className="pm-dirty">изменён</em> : null}
            </div>
          </div>
          <div className="pm-main-actions">
            <button
              type="button"
              className={quietBtn}
              onClick={() => void handleCopy()}
              disabled={!text.trim()}
              title="Скопировать текст промта"
            >
              {copiedFlash ? (
                <Check className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden />
              )}
              <span>{copiedFlash ? "Скопировано" : "Копировать"}</span>
            </button>
            <button
              type="button"
              className={quietBtn}
              onClick={handleDelete}
              disabled={!selectedId}
              title="Удалить промт"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              <span>Удалить</span>
            </button>
          </div>
        </header>

        <div className="pm-editor">
          {loadError ? (
            <div className="pm-state is-error">
              <X className="h-7 w-7" aria-hidden />
              <p>{loadError}</p>
              <span>Файл не изменён. Исправьте или удалите повреждённый JSON и перезапустите приложение.</span>
            </div>
          ) : (
            <div className="pm-form">
              <label className="pm-field">
                <span>Заголовок</span>
                <input
                  ref={titleRef}
                  className="theme-input"
                  value={title}
                  onChange={(event) => onTitleChange(event.target.value)}
                  placeholder="Например: системный промт для ревью кода"
                  spellCheck={false}
                />
              </label>
              <label className="pm-field pm-field--grow">
                <span>Текст промта</span>
                <ChatMonoScroll ref={textScrollRef} className="pm-text-scroll">
                  <textarea
                    ref={textareaRef}
                    className="theme-input"
                    value={text}
                    onChange={handleTextInput}
                    placeholder="Введите текст промта…"
                    spellCheck={false}
                  />
                </ChatMonoScroll>
              </label>
            </div>
          )}
        </div>

        {confirm ? (
          <div className="pm-confirm" role="group" aria-label="Подтверждение действия">
            <span className="pm-confirm-text">{confirm.message}</span>
            <div className="pm-confirm-actions">
              <button type="button" className={quietBtn} onClick={() => setConfirm(null)}>
                Отмена
              </button>
              <button
                type="button"
                className={`${quietBtn}${confirm.danger ? " is-danger" : ""}`}
                onClick={runConfirm}
              >
                {confirm.confirmLabel}
              </button>
            </div>
          </div>
        ) : null}

        <footer className="pm-foot">
          <div className="pm-foot-status">
            {saveError ? (
              <span className="pm-save-error">{saveError}</span>
            ) : savedFlash ? (
              <span className="pm-saved">
                <Check className="h-3.5 w-3.5" aria-hidden /> Сохранено
              </span>
            ) : (
              <span>
                {text.length.toLocaleString("ru-RU")} симв.
                {dirty ? " · черновик не сохранён" : ""}
              </span>
            )}
          </div>
          <button
            type="button"
            className={primaryBtn}
            onClick={() => void handleSave()}
            disabled={saving || loadError != null}
            title="Сохранить (Ctrl+S)"
          >
            <Save className="h-3.5 w-3.5" aria-hidden />
            <span>{saving ? "Сохранение…" : "Сохранить"}</span>
          </button>
        </footer>
      </main>
    </section>
  );
};

export default PromptsWorkspace;
