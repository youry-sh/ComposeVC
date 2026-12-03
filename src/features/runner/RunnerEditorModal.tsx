import React, { useRef, useState } from "react";
import { AlertTriangle, FolderOpen, Loader2, Satellite, X } from "lucide-react";
import type { AIModel, RunnerJob, RunnerTrigger } from "../../types";
import { shortPath } from "./lib/runnerFormat";
import type { ActionOutcome, CreateInput, EditForm, EditorState } from "./runnerTypes";
import { clampRetries, initialModelId } from "./runnerViewHelpers";
import { ScheduleField } from "./ScheduleField";

/** A daily schedule needs at least one time; everything else is always valid. */
const scheduleOk = (trigger: RunnerTrigger) => trigger.type !== "daily" || trigger.times.length > 0;

type EditorModalProps = {
  editor: NonNullable<EditorState>;
  models: AIModel[];
  defaultModelId: string;
  rootPath?: string | null;
  projectName?: string | null;
  creating: boolean;
  onClose: () => void;
  onCreate: (input: CreateInput) => Promise<ActionOutcome>;
  onSave: (runner: RunnerJob, form: EditForm) => Promise<ActionOutcome>;
};

export const RunnerEditorModal: React.FC<EditorModalProps> = ({
  editor,
  models,
  defaultModelId,
  rootPath,
  projectName,
  creating,
  onClose,
  onCreate,
  onSave,
}) => {
  const editing = editor.mode === "edit" ? editor.runner : null;

  // Создание: задача, расписание, модель, имя и повторы.
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [modelId, setModelId] = useState(() => initialModelId(defaultModelId, models));
  const [trigger, setTrigger] = useState<RunnerTrigger>({ type: "interval", intervalMinutes: 60 });
  const [retries, setRetries] = useState(2);
  const [createError, setCreateError] = useState<string | null>(null);

  // Редактирование: прежний набор полей.
  const [form, setForm] = useState<EditForm>(() => ({
    name: editing?.name || "",
    prompt: editing?.prompt || "",
    modelId: initialModelId(editing?.modelId || defaultModelId, models),
    trigger: editing?.trigger ?? { type: "interval", intervalMinutes: 60 },
    maxRetries: clampRetries(editing?.maxRetries),
    enabled: editing?.enabled !== false,
    useCurrentFolder: Boolean(editing?.rootPath) || Boolean(rootPath),
  }));

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const busy = editing ? saving : creating;
  const errorText = editing ? saveError : createError;
  const canSubmit = editing
    ? Boolean(form.prompt.trim() && form.modelId && scheduleOk(form.trigger))
    : Boolean(prompt.trim() && modelId && scheduleOk(trigger));

  const set = <K extends keyof EditForm>(key: K, value: EditForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  /** 7.5: повторный клик во время запроса игнорируется (ref обновляется синхронно). */
  const submitRef = useRef(false);

  const submit = async () => {
    if (submitRef.current) return;
    submitRef.current = true;
    try {
      if (editing) {
        if (saving) return;
        setSaving(true);
        setSaveError(null);
        try {
          const outcome = await onSave(editing, form);
          if (!outcome.ok) setSaveError(outcome.error || "Не удалось сохранить настройки.");
        } finally {
          setSaving(false);
        }
        return;
      }
      if (creating) return;
      setCreateError(null);
      const outcome = await onCreate({ prompt, modelId, name, trigger, maxRetries: retries });
      if (!outcome.ok) setCreateError(outcome.error || "Не удалось создать ранера.");
    } finally {
      submitRef.current = false;
    }
  };

  return (
    <div
      className="runner-editor-scrim fixed inset-0 z-[80] flex items-start justify-center theme-scrim p-6 animate-fade-in"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`runner-editor theme-panel mt-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl shadow-modal${
          editing ? "" : " runner-create"
        }`}
        role="dialog"
        aria-modal="true"
        aria-label={editing ? `Изменить ранера · ${editing.name}` : "Новый ранер"}
        aria-busy={busy}
      >
        <div className="flex items-center justify-between border-b border-ink-200 px-4 py-3">
          <div className="flex items-center gap-2 text-[13px] font-medium text-ink-950">
            <Satellite className="h-4 w-4 text-accent" />
            {editing ? `Изменить ранера · ${editing.name}` : "Новый ранер"}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-md text-ink-500 hover:bg-ink-100"
            aria-label="Закрыть"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div
          className={
            editing
              ? "min-h-0 flex-1 space-y-3 overflow-auto px-4 py-4 scrollbar-thin"
              : "runner-create-fields min-h-0 flex-1 overflow-auto px-4 py-4 scrollbar-thin"
          }
        >
          {!editing ? (
            <>
              <div className="runner-field">
                <label className="runner-field-label" htmlFor="runner-create-prompt">
                  Что делать
                </label>
                <textarea
                  id="runner-create-prompt"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  rows={4}
                  autoFocus
                  placeholder="Например: проверь сборку и пришли отчёт"
                  className="theme-input runner-create-textarea w-full px-2 py-2 text-[12px] outline-none placeholder:text-ink-500"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      if (canSubmit) void submit();
                    }
                  }}
                />
              </div>

              <ScheduleField value={trigger} onChange={setTrigger} />

              <div className="grid grid-cols-2 gap-3">
                <div className="runner-field">
                  <label className="runner-field-label" htmlFor="runner-create-name">
                    Название
                  </label>
                  <input
                    id="runner-create-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="из первой строки задачи"
                    className="theme-input h-8 w-full rounded-md px-2 text-[12px] outline-none placeholder:text-ink-500"
                  />
                </div>
                <div className="runner-field">
                  <label className="runner-field-label" htmlFor="runner-create-retries">
                    Повторы при сбое
                  </label>
                  <input
                    id="runner-create-retries"
                    type="number"
                    min={0}
                    max={5}
                    value={retries}
                    onChange={(event) => setRetries(clampRetries(event.target.value))}
                    className="theme-input h-8 w-full rounded-md px-2 text-[12px] outline-none"
                  />
                </div>
              </div>

              <div className="runner-field">
                <label className="runner-field-label" htmlFor="runner-create-model">
                  Модель
                </label>
                <select
                  id="runner-create-model"
                  value={modelId}
                  onChange={(event) => setModelId(event.target.value)}
                  className="runner-select"
                >
                  {models.length === 0 && <option value="">— модели не настроены —</option>}
                  {models.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name || model.id}
                    </option>
                  ))}
                </select>
                {models.length === 0 && (
                  <div className="runner-field-hint is-error">
                    Сначала добавьте провайдера и модель в настройках
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="runner-field">
              <label className="runner-field-label">
                Название
              </label>
              <input
                value={form.name}
                onChange={(event) => set("name", event.target.value)}
                placeholder="Мой ранер"
                className="theme-input h-8 w-full rounded-md px-2 text-[12px] outline-none"
              />
            </div>
            <div className="runner-field">
              <label className="runner-field-label">
                Модель
              </label>
              <select
                value={form.modelId}
                onChange={(event) => set("modelId", event.target.value)}
                className="runner-select"
              >
                {models.length === 0 && <option value="">— модели не настроены —</option>}
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name || model.id}
                  </option>
                ))}
              </select>
              {models.length === 0 && (
                <div className="runner-field-hint is-error">
                  Сначала добавьте провайдера и модель в настройках
                </div>
              )}
            </div>
          </div>

          <div className="runner-field">
            <label className="runner-field-label">
              Промт — задача ранера
            </label>
            <textarea
              value={form.prompt}
              onChange={(event) => set("prompt", event.target.value)}
              rows={6}
              placeholder={"Опиши задачу, которую ранер выполняет бесконечно.\nНапример: каждые 30 минут проверяй новости по теме X, сохраняй отчёт в reports/news.md и пиши сводку."}
              className="theme-input w-full resize-y rounded-md px-2 py-2 font-mono text-[11px] outline-none placeholder:text-ink-500"
            />
          </div>

          <ScheduleField value={form.trigger} onChange={(next) => set("trigger", next)} />

          <div className="grid grid-cols-2 gap-3">
            <div className="runner-field">
              <label className="runner-field-label">
                Повторы при сбое
              </label>
              <input
                type="number"
                min={0}
                max={5}
                value={form.maxRetries}
                onChange={(event) => set("maxRetries", clampRetries(event.target.value))}
                className="theme-input h-8 w-full rounded-md px-2 text-[12px] outline-none"
              />
            </div>
            <div className="flex items-end">
              <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md border border-ink-300 px-2 text-[11px] text-ink-700">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) => set("enabled", event.target.checked)}
                  className="h-3.5 w-3.5 accent-accent"
                />
                Включён
              </label>
            </div>
          </div>

          <div className="runner-field">
            <label className="runner-field-label">
              Рабочая папка
            </label>
            <label className="flex items-center gap-2 rounded-md border border-ink-200 bg-ink-50 px-2 py-1.5 text-[11px] text-ink-700">
              <input
                type="checkbox"
                checked={form.useCurrentFolder}
                onChange={(event) => set("useCurrentFolder", event.target.checked)}
                className="h-3.5 w-3.5 accent-accent"
              />
              <FolderOpen className="h-3.5 w-3.5 text-ink-400" />
              <span className="truncate">
                {form.useCurrentFolder && rootPath
                  ? shortPath(rootPath, 70)
                  : projectName
                    ? projectName
                    : "Текущая открытая папка"}
              </span>
            </label>
          </div>
            </>
          )}
        </div>

        <div className="runner-create-foot border-t border-ink-200 px-4 py-3">
          <div className="runner-create-actions">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-8 rounded-md border border-ink-300 px-3 text-[11px] text-ink-700 hover:bg-ink-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !canSubmit}
              aria-busy={busy}
              className="runner-create-submit theme-primary inline-flex h-8 items-center gap-1.5 rounded-md px-4 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {editing
                ? saving
                  ? "Сохраняем…"
                  : "Сохранить"
                : creating
                  ? "Создаём…"
                  : "Создать"}
            </button>
          </div>
          {errorText && (
            <div className="runner-create-error" role="alert">
              <AlertTriangle aria-hidden="true" />
              <span>{errorText}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
