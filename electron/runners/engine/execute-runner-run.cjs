const { store, SCHEMA_VERSION, clampMaxRetries } = require("./00-requires.cjs");
const { running, runners, state, activeRunIds, bus, defaultStats, RUNNER_CONTEXT_TOKENS, RUNNER_AUTO_COMPACT_TOKENS, RETRY_BACKOFF_MS, computeNextRun } = require("./poll-ms.cjs");
const { nextProgressSeq, emitRunners, releaseRunState, publicReport } = require("./duration-ms-of.cjs");
const { runnerSystemPrompt, sleep, summarizeText, trimToolSteps } = require("./summarize-text.cjs");


async function executeRunnerRun(runnerId, opts = {}) {
  const entry = running.get(runnerId);
  const runner = runners.get(runnerId);
  if (!entry) return { ok: false, error: "not running" };
  if (!runner) {
    running.delete(runnerId);
    return { ok: false, error: "runner not found" };
  }
  if (runner.enabled === false && opts.manual !== true) {
    running.delete(runnerId);
    return { ok: false, error: "disabled" };
  }

  const config =
    typeof state.readProviderConfig === "function"
      ? await state.readProviderConfig().catch(() => null)
      : null;
  const model = config?.models?.find((m) => m.id === runner.modelId) || null;
  const modelName = model?.name || runner.modelId;

  const trigger = String(opts.trigger || entry.trigger || (opts.manual ? "manual" : "interval"));
  const message = opts.message != null ? String(opts.message).trim() : entry.message || null;
  const reportId = store.uid("rep");
  const startedAt = Date.now();
  const abortController = entry.abortController;
  const toolSteps = [];

  const report = {
    version: SCHEMA_VERSION,
    id: reportId,
    runnerId: runner.id,
    runnerName: runner.name,
    trigger,
    message,
    startedAt,
    finishedAt: null,
    status: "running",
    modelId: runner.modelId,
    modelName,
    prompt: runner.prompt,
    summary: "",
    text: "",
    error: null,
    usage: null,
    toolSteps: [],
    toolCount: 0,
    bootId: state.bootId,
    heartbeatAt: startedAt,
    attempt: 1,
    hidden: false,
  };

  running.set(runner.id, { ...entry, reportId, startedAt, trigger, message, pending: false });
  // M2/M4: с этого момента ран принадлежит ЭТОМУ процессу — pending-фаза ещё не ран.
  activeRunIds.add(reportId);
  let lastToolName = null;
  /**
   * 5.5: единый payload `runner:progress`. Поле `progress` сохранено для обратной
   * совместимости; коалесинг делает main, движок только выдаёт события.
   */
  const emitRunProgress = (progress) => {
    bus.emit("progress", {
      runnerId: runner.id,
      reportId,
      status: report.status || "running",
      startedAt: report.startedAt,
      finishedAt: report.finishedAt || null,
      toolCount: toolSteps.length,
      lastToolName,
      attempt: report.attempt || 1,
      seq: nextProgressSeq(runner.id),
      progress,
    });
  };
  runner.lastRunAt = startedAt;
  runner.lastStatus = "running";
  runner.lastError = null;
  runner.lastReportId = reportId;
  runner.stats = { ...defaultStats(), ...(runner.stats || {}) };
  runner.stats.totalRuns = (runner.stats.totalRuns || 0) + 1;
  try {
    await store.writeRunnerFile(runner);
    // store.writeReportFile атомарно пишет тело (version:2) и запись в `_index.json`.
    await store.writeReportFile(report);
  } catch {
    /* */
  }
  bus.emit("status", { runnerId: runner.id, reportId, status: "running", trigger });
  emitRunners();

  const sender = typeof state.getMainSender === "function" ? state.getMainSender() : null;
  const event = {
    sender:
      sender || {
        send() {},
        isDestroyed: () => true,
      },
  };

  const promptLines = [`# Runner: ${runner.name}`, "", runner.prompt || ""];
  if (message) {
    promptLines.push("", `Новый запрос от пользователя: "${message}"`);
  }
  promptLines.push("", "Выполни задачу полностью до конца и напиши финальный отчёт.");

  // M16: единственное приведение — clampMaxRetries (0 остаётся 0).
  const maxRetries = clampMaxRetries(runner.maxRetries);
  let result = null;
  let errorText = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    // M3/M10: номер попытки (1-based) и heartbeat живут в памяти отчёта,
    // на диск уходят при старте и при финальной записи (D1).
    report.attempt = attempt + 1;
    report.heartbeatAt = Date.now();
    if (abortController.signal.aborted) {
      errorText = "Stopped";
      break;
    }
    if (typeof state.executeChatRequest !== "function") {
      errorText = "executeChatRequest not bound";
      break;
    }
    try {
      result = await state.executeChatRequest(
        event,
        {
          modelId: runner.modelId,
          rootPath: runner.rootPath || null,
          projectName: runner.projectName || runner.name || "Runner",
          messages: [{ role: "user", content: promptLines.join("\n") }],
          sessionId: `runner-${runner.id}-${reportId}`,
        },
        {
          persistSession: false,
          systemPrompt: runnerSystemPrompt(),
          agentMode: "lopster",
          // 5.5: `progressChannel` НЕ передаём — иначе сырые agent-progress события
          // уходили бы прямо в IPC `runner:progress` мимо коалесера, с форматом без
          // `runnerId`/`reportId`/`seq` (UI их отбрасывал, но контракт нарушался).
          // В UI прогресс идёт единственным путём: `bus.emit("progress")` →
          // коалесинг в main → `runner:progress`. Шаги собирает `onProgress` ниже.
          agentId: `runner:${runner.id}`,
          maxContextTokens: RUNNER_CONTEXT_TOKENS,
          autoCompactTokens: RUNNER_AUTO_COMPACT_TOKENS,
          onProgress: (progress) => {
            try {
              // D1: heartbeat живёт в памяти отчёта и уходит на диск только
              // при старте и при финальной записи.
              report.heartbeatAt = Date.now();
              if (progress?.type === "tool_start" || progress?.type === "tool_end") {
                const toolName = progress.name || progress.toolName || progress.tool || "";
                if (toolName) lastToolName = toolName;
                toolSteps.push({
                  at: Date.now(),
                  type: progress.type,
                  name: toolName,
                  label: progress.label || "",
                  ok: progress.ok,
                  error: progress.error || null,
                });
                if (toolSteps.length > store.MAX_TOOL_STEPS * 2) {
                  toolSteps.splice(0, toolSteps.length - store.MAX_TOOL_STEPS);
                }
              }
              emitRunProgress(progress);
            } catch {
              /* */
            }
          },
        }
      );
      break;
    } catch (error) {
      errorText = error?.message || String(error);
      if (abortController.signal.aborted || error?.name === "AbortError" || error?.stopped) {
        break;
      }
      if (attempt < maxRetries) {
        report.heartbeatAt = Date.now();
        emitRunProgress({
          type: "status",
          label: `Ошибка запуска (попытка ${attempt + 1}/${maxRetries + 1}) — повтор через ${Math.round(
            (RETRY_BACKOFF_MS * (attempt + 1)) / 1000
          )}с…`,
          error: errorText,
        });
        await sleep(RETRY_BACKOFF_MS * (attempt + 1));
      }
    }
  }

  const finishedAt = Date.now();
  const stopped = Boolean(result?.stopped) || abortController.signal.aborted;
  const status = stopped
    ? "stopped"
    : errorText && !result?.text
      ? "error"
      : errorText
        ? "error"
        : "success";
  const text = String(result?.text || errorText || "").slice(0, store.MAX_REPORT_TEXT);

  const finalReport = {
    ...report,
    finishedAt,
    status,
    text,
    summary: summarizeText(text || errorText),
    error: errorText || (stopped ? "Stopped" : null),
    usage: result?.usage || null,
    toolSteps: trimToolSteps(toolSteps),
    toolCount: toolSteps.length,
    heartbeatAt: finishedAt,
  };
  try {
    await store.writeReportFile(finalReport);
    // 6.4/M11: ретеншен; store.pruneReports сам синхронно обновляет `_index.json`.
    await store.pruneReports(runner.id);
  } catch {
    /* */
  }

  if (status === "error") {
    runner.stats.totalErrors = (runner.stats.totalErrors || 0) + 1;
  }
  if (message) {
    runner.stats.lastMessage = message;
  }
  runner.lastStatus = status;
  runner.lastError = finalReport.error;
  runner.lastReportId = reportId;
  runner.lastRunAt = startedAt;
  runner.updatedAt = Date.now();
  // Ран завершён: отчёт больше не принадлежит живым ранам этого процесса (M2/M4).
  releaseRunState(runner.id);

  const refreshed = runners.get(runner.id);
  if (refreshed) {
    if (refreshed.enabled !== false) {
      refreshed.nextRunAt = computeNextRun(refreshed, finishedAt);
    } else {
      refreshed.nextRunAt = null;
    }
    refreshed.updatedAt = Date.now();
    try {
      await store.writeRunnerFile(refreshed);
    } catch {
      /* */
    }
  }
  emitRunners();
  bus.emit("status", {
    runnerId: runner.id,
    reportId,
    status,
    nextRunAt: refreshed ? refreshed.nextRunAt : null,
  });
  bus.emit("report", publicReport(finalReport, { full: true }));

  return { ok: status !== "error", status, report: publicReport(finalReport, { full: true }) };
}
module.exports = { executeRunnerRun };
