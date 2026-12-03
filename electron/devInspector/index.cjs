/**
 * Dev Inspector — main-process service.
 *
 * Four channels plus settings:
 *   devinspect:settings:get / :set   persisted default model + ticked skills
 *   devinspect:locate                source candidates for the picked element
 *   devinspect:capture               screenshot of EXACTLY the picked element
 *   devinspect:run / :stop           the mini agent (read/edit/create/delete)
 *
 * Everything stays inside this folder plus two thin wire-ups (main.cjs require
 * + preload bridge), so the feature cannot disturb the chat agent pipeline.
 */
"use strict";

const path = require("path");
const { webContents } = require("electron");
const store = require("./store.cjs");
const files = require("./files.cjs");
const { runInspector } = require("./loop.cjs");

const CAPTURE_MAX_SIDE = 1400;
const activeRuns = new Map();

function normalizeRect(input) {
  const rect = input && typeof input === "object" ? input : {};
  const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  const x = Math.max(0, Math.floor(num(rect.x)));
  const y = Math.max(0, Math.floor(num(rect.y)));
  const width = Math.max(1, Math.floor(num(rect.width)));
  const height = Math.max(1, Math.floor(num(rect.height)));
  return { x, y, width, height };
}

async function captureElement(event, rectInput, webContentsId) {
  let target = event?.sender;
  const guestId = Number(webContentsId);
  if (Number.isInteger(guestId) && guestId > 0) {
    // dev-ai in the Web Engine: the rect belongs to the GUEST page, so the
    // screenshot must come from the guest webContents, not the IDE window.
    const guest = webContents.fromId(guestId);
    if (!guest || guest.isDestroyed()) return { ok: false, error: "страница недоступна" };
    target = guest;
  }
  if (!target || target.isDestroyed?.()) {
    return { ok: false, error: "окно недоступно" };
  }
  const rect = normalizeRect(rectInput);
  let image = await target.capturePage(rect);
  if (!image || image.isEmpty()) {
    image = await webContents.capturePage();
  }
  if (!image || image.isEmpty()) return { ok: false, error: "пустой скриншот" };
  const size = image.getSize();
  if (size.width > CAPTURE_MAX_SIDE || size.height > CAPTURE_MAX_SIDE) {
    const scale = CAPTURE_MAX_SIDE / Math.max(size.width, size.height);
    image = image.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: "best",
    });
  }
  const finalSize = image.getSize();
  return {
    ok: true,
    dataUrl: image.toDataURL(),
    width: finalSize.width,
    height: finalSize.height,
    rect,
  };
}

function registerDevInspector(options = {}) {
  const { ipcMain, app, readProviderConfig, appRootPath } = options;
  if (!ipcMain) throw new Error("registerDevInspector requires ipcMain");
  if (typeof readProviderConfig !== "function") {
    throw new Error("registerDevInspector requires readProviderConfig");
  }

  const userDataPath = () => app.getPath("userData");
  const projectRoot = (requested, target) =>
    target === "web"
      ? files.resolveProjectRoot(requested, appRootPath)
      : files.resolveRoot(appRootPath, requested);

  ipcMain.handle("devinspect:settings:get", async () => {
    try {
      const config = await readProviderConfig();
      const settings = await store.read(userDataPath());
      return {
        ok: true,
        settings,
        chatModelId: config?.selectedModelId || "",
        roots: {
          app: appRootPath || "",
          resolved: projectRoot(null),
        },
      };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  });

  ipcMain.handle("devinspect:settings:set", async (_event, patch) => {
    try {
      const settings = await store.write(userDataPath(), patch || {});
      return { ok: true, settings };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  });

  ipcMain.handle("devinspect:locate", async (_event, input) => {
    try {
      const root = projectRoot(input?.rootPath, input?.target);
      const result = await files.locateSources(root, input?.tokens);
      return { ok: true, root, hits: result.hits, rootLabel: path.basename(root) };
    } catch (error) {
      return { ok: false, error: String(error?.message || error), hits: [] };
    }
  });

  ipcMain.handle("devinspect:capture", async (event, input) => {
    try {
      // IDE: a bare rect. Web Engine: { rect, webContentsId, zoom } of the guest.
      const payload = input && typeof input === "object" ? input : {};
      const rect = payload.rect && typeof payload.rect === "object" ? payload.rect : payload;
      return await captureElement(event, rect, payload.webContentsId);
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  });

  ipcMain.handle("devinspect:stop", async (_event, requestId) => {
    const id = typeof requestId === "string" ? requestId : "";
    const run = activeRuns.get(id);
    if (!run) return { ok: false, error: "запуск не найден" };
    run.controller.abort();
    activeRuns.delete(id);
    return { ok: true };
  });

  ipcMain.handle("devinspect:run", async (event, input = {}) => {
    const requestId =
      typeof input?.requestId === "string" && input.requestId.trim()
        ? input.requestId.trim()
        : `devinspect-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sender = event?.sender;
    const emit = (payload) => {
      try {
        if (sender && !sender.isDestroyed?.()) {
          sender.send("devinspect:progress", { requestId, ...payload });
        }
      } catch {
        /* window closed mid-run */
      }
    };

    const controller = new AbortController();
    const previous = activeRuns.get(requestId);
    if (previous) previous.controller.abort();
    activeRuns.set(requestId, { controller });

    try {
      const config = await readProviderConfig();
      const settings = await store.read(userDataPath());
      const root = projectRoot(input?.rootPath, input?.target);

      emit({ type: "start", model: input?.modelId || settings.modelId || config?.selectedModelId || "" });

      const result = await runInspector({
        config,
        settings,
        request: input,
        root,
        userDataPath: userDataPath(),
        signal: controller.signal,
        onEvent: emit,
      });

      emit({ type: "done", summary: result.summary });
      return { ...result, requestId, root, rootLabel: path.basename(root) };
    } catch (error) {
      const message = String(error?.message || error);
      const aborted = controller.signal.aborted;
      emit({ type: "error", error: aborted ? "остановлено" : message });
      return { ok: false, aborted, error: aborted ? "остановлено" : message, requestId };
    } finally {
      const current = activeRuns.get(requestId);
      if (current && current.controller === controller) activeRuns.delete(requestId);
    }
  });

  return { projectRoot };
}

module.exports = { registerDevInspector };
