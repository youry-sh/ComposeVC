import React, { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Download, Loader2, Trash2 } from "lucide-react";
import type { RunnerReport } from "../../types";
import { formatDuration, formatWhen, statusLabel } from "./lib/runnerFormat";
import { numberOrNull, statusChipClass } from "./runnerViewHelpers";
import { chunkText, PROMPT_LINES, REPORT_PREVIEW_CHARS, REPORT_STEPS_MAX } from "./reportHelpers";

type ReportViewProps = {
  report: RunnerReport;
  /** Длина текста отчёта — для «Показать полностью (N)» (M10). */
  textTotal: number;
  /** Полный текст, полученный отдельным запросом; `null` — ещё не загружен. */
  fullText: string | null;
  loadingFull: boolean;
  savingTxt: boolean;
  hiding: boolean;
  onLoadFull: () => void;
  onDownload: () => void;
  onHide: () => void;
};

/** Микрополе вердикт-шапки: подпись + значение (одна строка, mono). */
const ReportFact: React.FC<{ label: string; value: string; title?: string; warn?: boolean }> = ({
  label,
  value,
  title,
  warn,
}) => (
  <span className="runner-verdict-meta-item">
    <span className="shrink-0">{label}</span>
    <span
      className={`runner-verdict-num min-w-0 truncate${warn ? " is-warn" : ""}`}
      title={title ?? value}
    >
      {value}
    </span>
  </span>
);

/** Время шага инструмента: `чч:мм:сс` местного времени, `—` без отметки. */
function stepClock(at?: number | null): string {
  const stamp = numberOrNull(at);
  if (stamp == null) return "—";
  try {
    return new Date(stamp).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "—";
  }
}

/**
 * Экран отчёта (M10), порядок блоков строгий:
 * вердикт-шапка → ошибка → summary → запрос → шаги инструментов → текст.
 * Полный текст живёт только после клика, рендер — чанками по 25 000 символов.
 */
export const ReportView: React.FC<ReportViewProps> = ({
  report,
  textTotal,
  fullText,
  loadingFull,
  savingTxt,
  hiding,
  onLoadFull,
  onDownload,
  onHide,
}) => {
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [stepsMode, setStepsMode] = useState<"all" | "errors">("all");
  const [showFull, setShowFull] = useState(false);

  const status = String(report.status ?? "");
  const attempt = numberOrNull(report.attempt) ?? 1;
  const steps = Array.isArray(report.toolSteps) ? report.toolSteps : [];
  const lastSteps = steps.length > REPORT_STEPS_MAX ? steps.slice(-REPORT_STEPS_MAX) : steps;
  const errorSteps = lastSteps.filter((step) => step.ok === false || Boolean(step.error));
  const shownSteps = stepsMode === "errors" ? errorSteps : lastSteps;
  const toolCount = numberOrNull(report.toolCount) ?? steps.length;

  const promptText = String(report.prompt ?? "");
  const promptLong =
    promptText.split(/\r?\n/).length > PROMPT_LINES || promptText.length > 240;

  const text = String(report.text ?? "");
  const preview = text.slice(0, REPORT_PREVIEW_CHARS);
  // Если main отдаёт превью, полный текст приходит отдельным запросом.
  const knownFull = fullText ?? (text.length > REPORT_PREVIEW_CHARS ? text : null);
  const hasMore = textTotal > REPORT_PREVIEW_CHARS;
  const chunks = showFull && knownFull != null ? chunkText(knownFull) : [];

  const startedAt = numberOrNull(report.startedAt);
  const finishedAt = numberOrNull(report.finishedAt);
  const declaredDuration = numberOrNull(report.durationMs);
  const duration =
    startedAt != null && finishedAt != null
      ? formatDuration(Math.max(0, finishedAt - startedAt))
      : declaredDuration != null
        ? formatDuration(declaredDuration)
        : "—";

  const reveal = () => {
    if (showFull) {
      setShowFull(false);
      return;
    }
    setShowFull(true);
    if (knownFull == null) onLoadFull();
  };

  return (
    <div className="flex min-w-0 flex-col">
      {/* 1. Вердикт-шапка: имя, статус, длительность, модель, попытка, инструменты, начало. */}
      <div className="runner-verdict">
        <div className="runner-verdict-top">
          <span className="runner-verdict-title" title={report.runnerName || report.id}>
            {report.runnerName || report.runnerId || "—"}
          </span>
          <span className={`runner-chip ${statusChipClass(status)}`.trim()}>
            {statusLabel(status)}
          </span>
        </div>
        <div className="runner-verdict-meta">
          <ReportFact label="длительность" value={duration} />
          <ReportFact
            label="модель"
            value={report.modelName || report.modelId || "—"}
            title={report.modelId || undefined}
          />
          <ReportFact label="попытка" value={String(attempt)} warn={attempt > 1} />
          <ReportFact label="инструментов" value={String(toolCount)} />
          <ReportFact label="начало" value={formatWhen(report.startedAt)} />
        </div>
      </div>

      <div className="min-w-0 px-3 pb-1 pt-1">
        {/* 2. Ошибка. */}
      {report.error && (
        <div className="mt-3 flex items-start gap-1.5 rounded-md border border-status-err-border bg-status-err-bg px-2 py-1.5 text-[11px] text-status-err">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="min-w-0 whitespace-pre-wrap break-words">{report.error}</span>
        </div>
      )}

      {/* 3. Summary. */}
      {report.summary && (
        <div className="mt-3 rounded-md border border-ink-200 bg-ink-50 px-3 py-2 text-[11px] leading-relaxed text-ink-700">
          {report.summary}
        </div>
      )}

      {/* 4. Запрос: 4 строки + «Развернуть»; пустой prompt — блок скрыт целиком. */}
      {promptText.trim() && (
        <section className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-medium uppercase tracking-wide text-ink-500">Запрос</span>
            {promptLong && (
              <button
                type="button"
                onClick={() => setPromptExpanded((value) => !value)}
                aria-expanded={promptExpanded}
                className="runner-report-text-toggle"
              >
                {promptExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                {promptExpanded ? "Свернуть" : "Развернуть"}
              </button>
            )}
          </div>
          <div
            className={`mt-1 whitespace-pre-wrap break-words rounded-md border border-ink-200 bg-ink-50 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-800 ${
              promptExpanded ? "" : "line-clamp-4"
            }`}
          >
            {promptText}
          </div>
        </section>
      )}

      </div>

      {/* 5. Шаги инструментов: тулбар с счётчиком и «Все / только ошибки», окно 280px. */}
      {lastSteps.length > 0 && (
        <>
          <div className="runner-report-toolbar mt-3">
            <span className="runner-report-toolbar-title">Инструменты</span>
            <span
              className={`runner-report-count${errorSteps.length > 0 ? " is-warn" : ""}`}
              title={
                steps.length > REPORT_STEPS_MAX ? `показаны последние ${REPORT_STEPS_MAX}` : undefined
              }
            >
              {lastSteps.length}
            </span>
            <div className="runner-seg-group" role="group" aria-label="Инструменты">
              <button
                type="button"
                onClick={() => setStepsMode("all")}
                aria-pressed={stepsMode === "all"}
                className={`runner-seg${stepsMode === "all" ? " is-active" : ""}`}
              >
                Все
                <span className="runner-seg-count">{lastSteps.length}</span>
              </button>
              <button
                type="button"
                onClick={() => setStepsMode("errors")}
                aria-pressed={stepsMode === "errors"}
                className={`runner-seg${stepsMode === "errors" ? " is-active" : ""}`}
              >
                только ошибки
                <span className="runner-seg-count">{errorSteps.length}</span>
              </button>
            </div>
          </div>
          <div className="runner-report-steps">
            <div className="runner-report-steps-head" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </div>
            {shownSteps.length === 0 ? (
              <div className="runner-report-steps-empty">Ошибок в шагах нет</div>
            ) : (
              <div role="list">
                {shownSteps.map((step, index) => {
                  const failed = step.ok === false || Boolean(step.error);
                  const name = step.name || step.type || "шаг";
                  const label = step.label || "";
                  const detail = step.error ? (label ? `${label} · ${step.error}` : step.error) : label;
                  return (
                    <div
                      key={`${step.at || index}-${index}`}
                      role="listitem"
                      className={`runner-report-step${failed ? " is-error" : ""}`}
                    >
                      <span
                        className="runner-report-step-mark"
                        title={failed ? "ошибка" : "ок"}
                      >
                        {failed ? "!" : "✓"}
                      </span>
                      <span className="runner-report-step-name" title={name}>
                        {name}
                      </span>
                      <span className="runner-report-step-label" title={detail || undefined}>
                        {detail}
                      </span>
                      <span className="runner-report-step-time">{stepClock(step.at)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* 6. Текст: первые 20 000 символов, полный — по клику, чанками. */}
      <div className={`runner-report-toolbar${lastSteps.length > 0 ? "" : " mt-3"}`}>
        <span className="runner-report-toolbar-title">Текст</span>
        <span className="runner-report-count" title={`${textTotal} симв.`}>
          {textTotal}
        </span>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {hasMore && (
            <button
              type="button"
              onClick={reveal}
              disabled={loadingFull}
              aria-expanded={showFull}
              className="runner-report-text-toggle"
            >
              {loadingFull ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
              ) : showFull ? (
                <ChevronUp className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
              )}
              {loadingFull ? "Загружаем…" : showFull ? "Свернуть" : `Показать полностью (${textTotal})`}
            </button>
          )}
          <button
            type="button"
            onClick={onDownload}
            disabled={savingTxt}
            className="runner-row-action"
            title="Сохранить отчёт в .txt (секреты и пути маскируются)"
          >
            {savingTxt ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Download aria-hidden="true" />
            )}
            Скачать .txt
          </button>
        </div>
      </div>
      <div className={`runner-report-text${showFull ? " is-expanded" : ""}`}>
        {showFull && chunks.length > 0 ? (
          chunks.map((chunk, index) => <span key={index}>{chunk}</span>)
        ) : showFull && loadingFull ? (
          "Загружаем…"
        ) : text ? (
          preview
        ) : loadingFull ? (
          "Загружаем…"
        ) : (
          "Текста нет"
        )}
      </div>

      <div className="flex items-center justify-end border-t border-ink-200 px-3 py-1.5">
        <button
          type="button"
          onClick={onHide}
          disabled={hiding}
          className="runner-row-action is-danger"
          title="Отчёт скроется из списка, файл на диске останется"
        >
          {hiding ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
          Удалить отчёт
        </button>
      </div>
    </div>
  );
};
