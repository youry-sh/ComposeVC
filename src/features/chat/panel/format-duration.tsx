import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from "react";
import {
  AgentToolProgress,
  AIModel,
  AIProvider,
  ChatBookmark,
  ChatImageAttachment,
  ChatMessage,
  ChatSessionPage,
  ChatSessionSummary,
  CompactionInfo,
  TodoItem,
  TurnStats,
  ReasoningEffort,
} from "../../../types";


/** 950 ms · 4.2 s · 1m 12s */
function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)} s`;
  const min = Math.floor(sec / 60);
  const rest = Math.round(sec - min * 60);
  return min < 60 ? `${min}m ${rest}s` : `${Math.floor(min / 60)}h ${min % 60}m`;
}


function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));
}


/**
 * End-of-answer summary of one turn: how long it worked, how fast the model
 * generated, how many tokens went in/out, tools and context. Shown once the
 * answer is complete; every chat panel keeps its own.
 */
const TurnStatsBar: React.FC<{ stats: TurnStats; compact?: boolean }> = React.memo(({ stats, compact = false }) => {
  const out = stats.completionTokens || 0;
  // A rate over a handful of tokens is noise, not speed.
  const measurable = out >= 20 && stats.generationMs > 0;
  const tokPerSec = measurable ? out / (stats.generationMs / 1000) : null;
  const msPerTok = measurable ? stats.generationMs / out : null;
  const approx = stats.estimated ? "≈" : "";
  const rows: Array<[string, string]> = [];
  if (stats.firstTokenMs != null) rows.push(["первый токен", formatDuration(stats.firstTokenMs)]);
  if (msPerTok != null) rows.push(["на токен", `${approx}${msPerTok.toFixed(msPerTok >= 10 ? 0 : 1)} ms`]);
  if (stats.promptTokens != null || out) {
    rows.push(["токены", `${approx}${formatTokens(stats.promptTokens || 0)} → ${approx}${formatTokens(out)}`]);
  }
  if (stats.modelCalls > 0) rows.push(["вызовы модели", `${stats.modelCalls} · ${formatDuration(stats.modelMs)}`]);
  if (stats.toolCalls > 0) rows.push(["инструменты", `${stats.toolCalls} · ${formatDuration(stats.toolMs)}`]);
  if (stats.contextTokens) {
    rows.push([
      "контекст",
      stats.contextLimit ? `${formatTokens(stats.contextTokens)} / ${formatTokens(stats.contextLimit)}` : formatTokens(stats.contextTokens),
    ]);
  }
  const finished = new Date(stats.finishedAt);
  const sameDay = finished.toDateString() === new Date().toDateString();
  const finishedLabel = sameDay
    ? finished.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : finished.toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  if (compact) {
    // Answer without file changes: one quiet line; full breakdown on hover.
    const title = [
      ...rows.map(([label, value]) => `${label}: ${value}`),
      tokPerSec != null ? `скорость: ${tokPerSec.toFixed(1)} tok/s` : "",
      stats.modelName ? `модель: ${stats.modelName}` : "",
      `завершено: ${finishedLabel}`,
    ]
      .filter(Boolean)
      .join("\n");
    return (
      <div className="turn-stats-line animate-fade-in" title={title} aria-label="Итоги ответа">
        <span className="turn-stats-line-time">{formatDuration(stats.totalMs)}</span>
        {tokPerSec != null ? <span>{approx}{tokPerSec.toFixed(tokPerSec >= 100 ? 0 : 1)} tok/s</span> : null}
        {stats.promptTokens != null || out ? (
          <span>
            in {approx}
            {formatTokens(stats.promptTokens || 0)} / out {approx}
            {formatTokens(out)}
          </span>
        ) : null}
        {stats.toolCalls > 0 ? <span>{stats.toolCalls} инстр.</span> : null}
        {stats.modelName ? <span className="turn-stats-line-model">{stats.modelName}</span> : null}
        <span>{finishedLabel}</span>
      </div>
    );
  }
  return (
    <div className="turn-stats" aria-label="Итоги ответа">
      <div className="turn-stats-hero">
        <span className="turn-stats-big" title="Время работы всего хода">
          {formatDuration(stats.totalMs)}
        </span>
        {tokPerSec != null ? (
          <span className="turn-stats-speed" title="Скорость генерации: от первого токена до конца ответа">
            {approx}
            {tokPerSec.toFixed(tokPerSec >= 100 ? 0 : 1)}
            <small>tok/s</small>
          </span>
        ) : null}
      </div>
      {rows.length ? (
        <dl className="turn-stats-grid">
          {rows.map(([label, value]) => (
            <React.Fragment key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : null}
      <div className="turn-stats-foot">
        <span className="turn-stats-model" title={stats.modelName || ""}>
          {stats.modelName || "—"}
        </span>
        <span>{finishedLabel}</span>
      </div>
    </div>
  );
});
export { formatDuration, formatTokens, TurnStatsBar };
