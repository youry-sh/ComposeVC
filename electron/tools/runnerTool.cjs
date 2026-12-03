const engine = require("../runners/runnerEngine.cjs");
const actions = require("../runners/runnerActions.cjs");

const ACTIONS = [
  "list",
  "search",
  "get",
  "create",
  "update",
  "delete",
  "enable",
  "disable",
  "run",
  "stop",
  "reports",
  "get_report",
  "delete_report",
  "models",
];

function clip(text, max = 140) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function compactRunner(runner) {
  if (!runner) return null;
  const trigger = runner.trigger || {};
  return {
    id: runner.id,
    name: runner.name,
    enabled: runner.enabled !== false,
    trigger: trigger.type ? trigger : { type: "off" },
    modelId: runner.modelId,
    promptPreview: clip(runner.prompt, 160),
    rootPath: runner.rootPath || null,
    projectName: runner.projectName || null,
    lastStatus: runner.lastStatus || "idle",
    lastError: runner.lastError || null,
    lastRunAt: runner.lastRunAt || null,
    nextRunAt: runner.nextRunAt || null,
    running: Boolean(runner.running),
    queued: Boolean(runner.queued),
    maxRetries: runner.maxRetries,
    stats: runner.stats || null,
  };
}

function haystack(runner) {
  return [
    runner.id,
    runner.name,
    runner.prompt,
    runner.modelId,
    runner.projectName,
    runner.rootPath,
    runner.lastStatus,
    runner.lastError,
    runner.trigger?.type,
    runner.enabled === false ? "disabled off" : "enabled on",
    runner.running ? "running" : "",
    runner.queued ? "queued" : "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Расшифровка конверта runnerActions: успех -> data, ошибка -> Error с кодом. */
function unwrapResult(result) {
  if (result && result.ok === true) return result.data;
  const error = (result && result.error) || {};
  const failure = new Error(error.message || "runner action failed");
  failure.code = error.code || "INTERNAL";
  failure.details = error.details || null;
  throw failure;
}

async function resolveRunner(input) {
  return actions.resolveRunner(input || {});
}

module.exports = {
  name: "runner",
  description:
    "Manage ComposeVC Runner tab jobs — background autonomous agents with a standing prompt, model, and optional interval timer. " +
    "Use this instead of bash loops or sleep when the user wants a recurring or on-demand runner. " +
    "Actions: list, search, get, create, update, delete, enable, disable, run, stop, reports, get_report, delete_report, models. " +
    "Create needs prompt (task) and a schedule: intervalMinutes (every N minutes), triggerType=daily + times [\"09:00\",\"18:00\"] (+ optional days, 0=Sun), triggerType=once + at (ISO date/time or ms), or triggerType=off for manual-only. " +
    "delete moves the runner to trash (soft delete — it stays restorable and its reports are kept 30 days); delete_report hides the report. " +
    "Identify jobs by id or name. Search matches name, prompt, model, status.",
  isReadOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ACTIONS,
        description:
          "list|search|get|create|update|delete|enable|disable|run|stop|reports|get_report|delete_report|models",
      },
      id: { type: "string", description: "Runner id (or pass name)" },
      name: { type: "string", description: "Runner name — create, or lookup for get/update/delete/run" },
      query: { type: "string", description: "search: keywords across name, prompt, model, status" },
      prompt: { type: "string", description: "Standing task/prompt the runner executes each run" },
      task: { type: "string", description: "Alias of prompt" },
      modelId: { type: "string", description: "Model config id. Defaults to the current chat model. action=models lists ids." },
      triggerType: {
        type: "string",
        enum: ["interval", "daily", "once", "off"],
        description: "interval = every N minutes; daily = at fixed local times; once = a single run at `at`; off = manual only (Ctrl+R / action=run)",
      },
      times: { type: "array", items: { type: "string" }, description: "daily: local times of day, \"HH:MM\"" },
      days: { type: "array", items: { type: "number" }, description: "daily: weekdays 0–6 (0 = Sunday); omit for every day" },
      at: { type: "string", description: "once: date/time of the run (ISO, local) or epoch ms" },
      intervalMinutes: {
        type: "number",
        description: "Timer interval in minutes (create/update). Minimum 1.",
      },
      interval: {
        type: "string",
        description: "Timer as '15', '30m', '1h', '2d' — converted to intervalMinutes",
      },
      minutes: { type: "number", description: "Alias of intervalMinutes" },
      enabled: { type: "boolean", description: "Whether the interval timer is armed" },
      maxRetries: { type: "number", description: "Retries on failure, 0–5 (default 2)" },
      message: { type: "string", description: "run: extra user request appended to this run" },
      rootPath: { type: "string", description: "Working folder. Defaults to the open project." },
      projectName: { type: "string" },
      useCurrentFolder: {
        type: "boolean",
        description: "create: bind to the current open folder (default true)",
      },
      runnerId: { type: "string", description: "Alias of id, also used with reports" },
      reportId: { type: "string", description: "get_report / delete_report" },
      limit: { type: "number", description: "list/search/reports max items (default 50, max 200)" },
    },
    required: ["action"],
    additionalProperties: true,
  },

  async execute(input = {}, context = {}) {
    const rawName = String(context.originalToolName || context.rawToolName || "")
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "");
    let action = String(input.action || input.command || "").trim().toLowerCase();
    if (!action && rawName === "create_runner") action = "create";
    if (!action && (rawName === "runners" || rawName === "manage_runners")) action = "list";
    if (!action) throw new Error(`action required: ${ACTIONS.join(", ")}`);

    const limit = Math.max(1, Math.min(200, Number(input.limit) || 50));

    if (action === "list") {
      const runners = (await engine.listRunners()).slice(0, limit).map(compactRunner);
      return { ok: true, count: runners.length, runners };
    }

    if (action === "search") {
      const query = String(input.query || input.q || input.search || "").trim().toLowerCase();
      const all = await engine.listRunners();
      const matched = (query ? all.filter((runner) => haystack(runner).includes(query)) : all)
        .slice(0, limit)
        .map(compactRunner);
      return { ok: true, query, count: matched.length, total: all.length, runners: matched };
    }

    if (action === "get") {
      const runner = await resolveRunner(input);
      return { ok: true, runner };
    }

    if (action === "create") {
      const data = unwrapResult(await actions.create(input, context));
      return { ok: true, created: true, runner: data.runner };
    }

    if (action === "update") {
      const data = unwrapResult(await actions.update(input));
      return { ok: true, updated: true, runner: data.runner };
    }

    if (action === "delete" || action === "remove") {
      // A12 / M7: инструмент ИИ удаляет только в корзину (soft). Физическое удаление —
      // отдельное подтверждённое действие в UI, не доступное модели.
      const data = unwrapResult(await actions.delete({ ...input, hard: false }));
      return {
        ok: true,
        deleted: true,
        id: data.id,
        name: data.name,
        error: null,
        soft: true,
        hard: false,
        reportFiles: data.reportFiles,
        trashEntry: data.trash ? data.trash.entryName : null,
        ttlDays: data.trash ? data.trash.ttlDays : null,
      };
    }

    if (action === "enable" || action === "disable") {
      const data = unwrapResult(
        await actions.update({
          id: input.id,
          runnerId: input.runnerId,
          runner_id: input.runner_id,
          name: input.name,
          runner: input.runner,
          enabled: action === "enable",
        })
      );
      return { ok: true, runner: compactRunner(data.runner) };
    }

    if (action === "run") {
      const data = unwrapResult(await actions.run(input));
      return {
        ok: data.ok !== false,
        queued: Boolean(data.queued),
        status: data.status || (data.queued ? "queued" : null),
        runner: compactRunner(data.runner || (await engine.getRunner(data.runnerId))),
        report: data.report || null,
        error: data.error || null,
        runId: data.runId || null,
        alreadyRunning: Boolean(data.alreadyRunning),
      };
    }

    if (action === "stop") {
      const data = unwrapResult(await actions.stop(input));
      return {
        ok: true,
        stopped: true,
        id: data.id,
        name: data.name,
        wasRunning: Boolean(data.wasRunning),
        runId: data.runId || null,
      };
    }

    if (action === "reports" || action === "list_reports") {
      const runnerId = input.runnerId || input.runner_id || input.id || input.name || null;
      let resolvedId = null;
      if (runnerId) {
        resolvedId = (await resolveRunner({ id: runnerId, name: input.name })).id;
      }
      const reports = await engine.listRunnerReports({
        runnerId: resolvedId,
        limit,
      });
      // D4: скрытые отчёты не попадают в список (движок уже фильтрует; страховка на границе ИИ).
      const visible = reports.filter((report) => !report || report.hidden !== true);
      return { ok: true, count: visible.length, runnerId: resolvedId, reports: visible };
    }

    if (action === "get_report") {
      const reportId = String(input.reportId || input.report_id || "").trim();
      if (!reportId) throw new Error("reportId is required");
      // Явный runnerId — это адрес каталога отчёта, а не ссылка на задачу. Отчёт-сирота
      // (каталог `reports/<id>/` без `runners/<id>.json`, 7.3/M9) читается напрямую:
      // resolveRunner() здесь не нужен и только мешал бы (задачи уже может не быть).
      const explicitRunnerId = String(input.runnerId || input.runner_id || "").trim();
      if (explicitRunnerId) {
        // D4: скрытый отчёт по известному id читается.
        const direct = await engine.getRunnerReport(explicitRunnerId, reportId);
        if (direct) return { ok: true, report: direct };
        // Обратная совместимость: в runnerId могло прийти имя задачи — разрешаем как раньше.
        let resolvedId = null;
        try {
          resolvedId = (await resolveRunner({ id: explicitRunnerId, name: input.name })).id;
        } catch {
          resolvedId = null;
        }
        if (resolvedId && resolvedId !== explicitRunnerId) {
          const report = await engine.getRunnerReport(resolvedId, reportId);
          if (report) return { ok: true, report };
        }
        throw new Error("report not found");
      }
      const runner = await resolveRunner(input);
      const report = await engine.getRunnerReport(runner.id, reportId);
      if (!report) throw new Error("report not found");
      return { ok: true, report };
    }

    if (action === "delete_report") {
      const runner = await resolveRunner(input);
      const reportId = String(input.reportId || input.report_id || "").trim();
      if (!reportId) throw new Error("reportId is required");
      // M8: удаление отчёта = скрытие (hidden:true), файл на диске остаётся.
      const data = unwrapResult(await actions.hideReport({ runnerId: runner.id, reportId }));
      return {
        ok: true,
        deleted: true,
        reportId,
        runnerId: runner.id,
        hidden: true,
        changed: Boolean(data.changed),
      };
    }

    if (action === "models") {
      const info = await actions.listModels();
      return { ok: true, count: info.models.length, selectedModelId: info.selectedModelId, models: info.models };
    }

    throw new Error(`Unknown runner action: ${action}. Use ${ACTIONS.join(", ")}`);
  },
};
