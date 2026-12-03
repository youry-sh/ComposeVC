const { app, session, path, userDataBackup, usageStore, ipcMain, protocol, fs, getProviderAdapter, BrowserWindow, runnerEngine, runnerActions, cliFast } = require("./00-requires.cjs");
const { readProviderConfig } = require("./default-provider-config.cjs");
const { createWindow } = require("./create-window.cjs");
const { legacyUsageSnapshot, PROFILE_TAB_IDS } = require("./legacy-usage-snapshot.cjs");
const { getMainSender } = require("./main-window.cjs");
const { executeChatRequest } = require("./execute-chat-request.cjs");
const { loadRuntimeFile, startRuntimeSaveTimer } = require("./quit-save-promise.cjs");


app.whenReady().then(async () => {
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
      callback(true);
    });
    session.defaultSession.setPermissionCheckHandler(() => true);
  } catch (error) {
    console.error("[permissions] media handler failed:", error?.message || error);
  }

  app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
  app.commandLine.appendSwitch("disk-cache-dir", path.join(app.getPath("userData"), "cache"));

  // A staged userData import is applied here — before any store opens its file —
  // so the restored chats/settings are what this session actually loads.
  try {
    const applied = await userDataBackup.applyPendingUserDataImport(app.getPath("userData"));
    if (applied?.applied) {
      console.log(
        `[userdata-import] applied ${applied.written} files (${applied.skipped} skipped)`
      );
    }
  } catch (error) {
    console.error("[userdata-import] apply failed:", error?.message || error);
  }

  // Cumulative runtime: load the stored base, then checkpoint every minute so
  // a hard kill loses at most ~1 minute of the current session.
  try {
    loadRuntimeFile();
  } catch {
    /* ignore */
  }
  try {
    usageStore.init(app.getPath("userData"));
  } catch (error) {
    console.error("[usage] init failed:", error?.message || error);
  }

  // ── Profile: таб «Profile», профиль и локальная статистика ───────────────
  try {
    const { registerProfileHandlers, getProfileRuntime } = require("../profile/profileIpc.cjs");
    const profileRuntime = getProfileRuntime({ app });
    registerProfileHandlers(ipcMain, {
      app,
      getLegacyUsage: legacyUsageSnapshot,
      getRuntimeDeps: () => ({
        userDataPath: app.getPath("userData"),
        validTabIds: PROFILE_TAB_IDS,
      }),
    });
    // Ровно один «заход» на запуск процесса, а не на окно.
    await profileRuntime.activityStore.recordOpen();

    // lopster-asset://<assetId> → байты из userData/profile/assets (без file://).
    protocol.handle("lopster-asset", async (request) => {
      try {
        const url = new URL(request.url);
        const raw = url.hostname || url.pathname.replace(/^\/+/, "").split("/")[0] || "";
        const assetId = decodeURIComponent(raw).trim();
        const resolved = profileRuntime.profileAssets.resolvePath(assetId);
        if (!resolved || !resolved.absPath) return new Response("Not found", { status: 404 });
        const data = await fs.promises.readFile(resolved.absPath);
        const mime = (resolved.meta && resolved.meta.mime) || "application/octet-stream";
        return new Response(data, {
          headers: { "Content-Type": mime, "Cache-Control": "no-cache" },
        });
      } catch (error) {
        console.warn("[profile] asset request failed:", error?.message || error);
        return new Response("Error", { status: 500 });
      }
    });
  } catch (error) {
    console.error("[profile] init failed:", error?.message || error);
  }

  try {
    cliFast.registerHandlers(ipcMain, app);
  } catch (error) {
    console.error("[cli-fast] init failed:", error?.message || error);
  }

  try {
    const { appRootPath } = require("./app-root-path.cjs");
    const { registerStudioMediaProtocol } = require("../studio/studioMediaProtocol.cjs");
    const { registerStudioIpc } = require("../studio/studioIpc.cjs");
    registerStudioMediaProtocol(protocol);
    registerStudioIpc(ipcMain, app, appRootPath);
  } catch (error) {
    console.error("[studio] init failed:", error?.message || error);
  }

  startRuntimeSaveTimer();

  // App-wide persistent telemetry (Proxy starts, CLI launches, top commands, Coding runs)
  const { appTelemetry } = require("../system/appTelemetry.cjs");
  appTelemetry.init(app.getPath("userData"));
  appTelemetry.recordAppStart();

  ipcMain.handle("telemetry:getFullStats", () => {
    let usage = null;
    try {
      const usageStore = require("../storage/usageStore.cjs");
      if (usageStore && typeof usageStore.snapshot === "function") {
        usage = usageStore.snapshot();
      }
    } catch {
      /* ignore */
    }
    return {
      ok: true,
      telemetry: appTelemetry.getSnapshot(),
      usage,
    };
  });

  ipcMain.handle("telemetry:recordModeOpen", (_event, modeId) => {
    appTelemetry.recordModeOpen(String(modeId || ""));
    return { ok: true };
  });

  ipcMain.handle("telemetry:setBio", (_event, bio) => ({
    ok: true,
    bio: appTelemetry.setBio(bio),
  }));

  ipcMain.handle("telemetry:resetStats", async () => {
    const telemetry = appTelemetry.reset();
    let usage = null;
    try {
      const usageStore = require("../storage/usageStore.cjs");
      if (usageStore && typeof usageStore.reset === "function") {
        usage = usageStore.reset();
      }
    } catch {
      /* ignore */
    }
    try {
      const { process: proxyProcess } = require("../proxy/index.cjs");
      if (typeof proxyProcess?.resetUsageStats === "function") {
        await proxyProcess.resetUsageStats(app.getPath("userData"));
      }
    } catch {
      /* ignore */
    }
    return { ok: true, telemetry, usage };
  });

  app.on("will-quit", () => {
    appTelemetry.flushSync();
  });

  // Hub settings (autostart toggles, animations, startup behavior)
  const hubSettings = require("../storage/hubSettings.cjs");
  const currentHubSettings = hubSettings.getHubSettings(app.getPath("userData"));

  ipcMain.handle("hub:getSettings", () => ({
    ok: true,
    settings: hubSettings.getHubSettings(app.getPath("userData")),
  }));

  ipcMain.handle("hub:updateSettings", async (_event, patch) => {
    const next = hubSettings.saveHubSettings(app.getPath("userData"), patch);
    // Sync proxy autoStart preference when toggled from Hub
    if (typeof patch?.autoStartProxy === "boolean" && !patch.autoStartProxy) {
      try {
        const { process: proxyProcess } = require("../proxy/index.cjs");
        if (typeof proxyProcess?.setAutoStart === "function") {
          proxyProcess.setAutoStart(app.getPath("userData"), false);
        }
      } catch {
        /* ignore */
      }
    }
    return { ok: true, settings: next };
  });

  // Proxy gateway runs as a SEPARATE child process (proxy/standalone.cjs) so
  // heavy streaming + log volume never freezes the app. Respect Hub setting.
  if (currentHubSettings.autoStartProxy) {
    try {
      const { process: proxyProcess } = require("../proxy/index.cjs");
      const boot = await proxyProcess.autoStartIfNeeded(app.getPath("userData"), {
        force: app.isPackaged && currentHubSettings.autoStartProxy,
      });
      if (boot.started) console.log("[proxy] auto-started on", boot.status?.baseUrl);
    } catch (error) {
      console.error("Proxy auto-start failed:", error?.message || error);
    }
  } else {
    console.log("[proxy] auto-start skipped by Hub settings");
  }

  try {
    if (currentHubSettings.autoStartRunner) {
      runnerEngine.start({
        userDataPath: app.getPath("userData"),
        executeChatRequest,
        getMainSender,
        readProviderConfig,
      });
    } else {
      console.log("[runner] auto-start skipped by Hub settings");
    }
    /**
     * 5.5: коалесинг `runner:progress` в шине main. Ключ — `runnerId::reportId`:
     * не чаще ~200 мс на ран, общий flush не чаще ~500 мс, последнее событие на ключ
     * побеждает. Финальные события (терминальный статус или появившийся `finishedAt`)
     * уходят немедленно. Таймеры создаются только внутри `broadcastRunner`.
     */
    const RUNNER_PROGRESS_KEY_MS = 200;
    const RUNNER_PROGRESS_FLUSH_MS = 500;
    const runnerProgressPending = new Map(); // ключ → { payload, timer }
    const runnerProgressOutbox = new Map(); // ключ → последний готовый payload
    let runnerProgressFlushTimer = null;
    let runnerProgressLastFlushAt = 0;

    const sendRunnerEvent = (channel, payload) => {
      let sent = 0;
      for (const win of BrowserWindow.getAllWindows()) {
        try {
          if (!win.isDestroyed()) {
            win.webContents.send(channel, payload);
            sent += 1;
          }
        } catch {
          /* окно умерло между проверкой и отправкой */
        }
      }
      return sent;
    };

    const clearRunnerProgressQueue = () => {
      for (const entry of runnerProgressPending.values()) {
        if (entry.timer) clearTimeout(entry.timer);
      }
      runnerProgressPending.clear();
      runnerProgressOutbox.clear();
      if (runnerProgressFlushTimer) {
        clearTimeout(runnerProgressFlushTimer);
        runnerProgressFlushTimer = null;
      }
    };

    const flushRunnerProgressOutbox = () => {
      if (!runnerProgressOutbox.size) return;
      const batch = Array.from(runnerProgressOutbox.values());
      runnerProgressOutbox.clear();
      runnerProgressLastFlushAt = Date.now();
      for (const payload of batch) sendRunnerEvent("runner:progress", payload);
    };

    const runnerProgressKey = (payload) => {
      const runnerKey = String((payload && (payload.runnerId || payload.runner_id)) || "");
      // `reportId` — у событий прогресса/статуса, `id` — у объекта отчёта.
      const reportKey = String((payload && (payload.reportId || payload.report_id || payload.id)) || "");
      if (!runnerKey && !reportKey) return "";
      return `${runnerKey}::${reportKey}`;
    };

    /** Терминальное событие рана отменяет недоставленную пачку прогресса по нему (7.6). */
    const cancelRunnerProgress = (key) => {
      if (!key) return;
      const pending = runnerProgressPending.get(key);
      if (pending) {
        if (pending.timer) clearTimeout(pending.timer);
        runnerProgressPending.delete(key);
      }
      runnerProgressOutbox.delete(key);
    };

    const RUNNER_TERMINAL_STATUSES = new Set([
      "success",
      "error",
      "stopped",
      "cancelled",
      "interrupted",
    ]);
    const isFinalRunnerProgress = (payload) => {
      if (!payload || typeof payload !== "object") return false;
      if (payload.finishedAt) return true;
      return RUNNER_TERMINAL_STATUSES.has(String(payload.status || "").toLowerCase());
    };

    const broadcastRunner = (channel, payload) => {
      if (channel !== "runner:progress") {
        sendRunnerEvent(channel, payload);
        return;
      }

      // Нет живых окон — очередь прогресса не копим (закрытие/перезагрузка окон).
      const hasWindow = BrowserWindow.getAllWindows().some((win) => {
        try {
          return !win.isDestroyed();
        } catch {
          return false;
        }
      });
      if (!hasWindow) {
        clearRunnerProgressQueue();
        return;
      }

      const key = runnerProgressKey(payload);
      if (!key || isFinalRunnerProgress(payload)) {
        // Финальное событие: ожидающее по этому рану снимаем и отправляем сразу.
        cancelRunnerProgress(key);
        sendRunnerEvent("runner:progress", payload);
        return;
      }

      const pending = runnerProgressPending.get(key);
      if (pending) {
        // Последнее событие на ключ побеждает; окно 200 мс уже тикает.
        pending.payload = payload;
        return;
      }

      const entry = { payload, timer: null };
      entry.timer = setTimeout(() => {
        runnerProgressPending.delete(key);
        runnerProgressOutbox.set(key, entry.payload);
        if (runnerProgressFlushTimer) return;
        const wait = Math.max(0, RUNNER_PROGRESS_FLUSH_MS - (Date.now() - runnerProgressLastFlushAt));
        if (wait === 0) {
          flushRunnerProgressOutbox();
          return;
        }
        runnerProgressFlushTimer = setTimeout(() => {
          runnerProgressFlushTimer = null;
          flushRunnerProgressOutbox();
        }, wait);
      }, RUNNER_PROGRESS_KEY_MS);
      runnerProgressPending.set(key, entry);
    };

    /**
     * M8: сервис действий сообщает о скрытии/показе отчёта как `{hidden, runnerId, reportId}`,
     * а окно перечитывает список отчётов по маркеру `deleted` (или применяет готовый `report`).
     * Добавляем маркер совместимости, не меняя сам payload и подписки окон.
     */
    const normalizeRunnerNotify = (channel, payload) => {
      if (channel !== "runner:report-changed" || !payload || typeof payload !== "object") return payload;
      if (payload.report || payload.deleted === true) return payload;
      if (typeof payload.hidden !== "boolean") return payload;
      return { ...payload, deleted: true, id: payload.id || payload.reportId || null };
    };

    runnerEngine.on("runners", (runnersList) =>
      broadcastRunner("runner:changed", { runners: runnersList })
    );
    runnerEngine.on("report", (report) => {
      // Терминальный отчёт завершает ран: его недоставленная пачка прогресса уже неактуальна.
      if (report && (report.finishedAt || RUNNER_TERMINAL_STATUSES.has(String(report.status || "").toLowerCase()))) {
        cancelRunnerProgress(runnerProgressKey(report));
      }
      broadcastRunner("runner:report-changed", { report });
    });
    runnerEngine.on("report-deleted", (payload) =>
      broadcastRunner("runner:report-changed", { deleted: true, ...payload })
    );
    runnerEngine.on("status", (payload) => {
      // Терминальный статус уходит немедленно и снимает ожидающий прогресс этого рана.
      if (RUNNER_TERMINAL_STATUSES.has(String((payload && payload.status) || "").toLowerCase())) {
        cancelRunnerProgress(runnerProgressKey(payload));
      }
      broadcastRunner("runner:status", payload);
    });
    runnerEngine.on("progress", (payload) => broadcastRunner("runner:progress", payload));
    runnerEngine.on("runner-deleted", (payload) =>
      broadcastRunner("runner:changed", { deleted: true, id: payload?.id })
    );

    // Закрытие окон: незавершённые пачки прогресса не должны висеть в таймерах.
    app.on("window-all-closed", () => {
      try {
        clearRunnerProgressQueue();
      } catch {
        /* */
      }
    });

    // M17/D2: сервис действий (soft-delete/корзина, скрытие отчётов, «Открыть логи»)
    // получает тот же путь данных и ту же шину; сбой инициализации только логируется.
    try {
      const actionsInit = runnerActions.init({
        userDataPath: app.getPath("userData"),
        notify: (channel, payload) => broadcastRunner(channel, normalizeRunnerNotify(channel, payload)),
      });
      if (actionsInit && typeof actionsInit.then === "function") {
        actionsInit
          .then((result) => {
            if (result && result.ok === true) return;
            const reason =
              (result && result.error && (result.error.message || result.error.code)) || "unknown error";
            console.error("[runner] actions init failed:", reason);
          })
          .catch((error) => console.error("[runner] actions init failed:", error?.message || error));
      }
    } catch (error) {
      console.error("[runner] actions init failed:", error?.message || error);
    }
  } catch (error) {
    console.error("Runner engine failed:", error?.message || error);
  }

  try {
    require("../system/deskBridge.cjs").start(() => {
      const focused = BrowserWindow.getFocusedWindow();
      if (focused && !focused.isDestroyed()) return focused;
      return BrowserWindow.getAllWindows().find((win) => !win.isDestroyed()) || null;
    });
  } catch (error) {
    console.error("[desk] bridge failed:", error?.message || error);
  }

  // Auto-update feed (GitHub Releases of the project repo). Safe in dev: the
  // module reports status "dev" and never touches the network there.
  try {
    const updater = require("../system/updater.cjs");
    updater.init(app.getPath("userData"));
    updater.startAutoCheck();
  } catch (error) {
    console.error("[updater] init failed:", error?.message || error);
  }

  createWindow({ intro: true });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow({ intro: true });
    }
  });
});
