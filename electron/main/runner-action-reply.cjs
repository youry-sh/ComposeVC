const { ipcMain, runnerEngine, runnerActions } = require("./00-requires.cjs");
const { readProviderConfig } = require("./default-provider-config.cjs");


// Runs one real query through the chosen backend so Settings can show exactly what works.
ipcMain.handle("websearch:test", async (_event, engine) => {
  const webSearchTool = require("../tools/webSearch.cjs");
  const started = Date.now();
  try {
    const out = await webSearchTool.execute({
      query: "electron contextBridge documentation",
      max_results: 3,
      engine: engine === "parallel" ? "parallel" : "jina",
    });
    return {
      ok: out.resultCount > 0,
      engine: out.engine,
      count: out.resultCount,
      ms: Date.now() - started,
      error: out.resultCount > 0 ? undefined : out.attempts?.find((a) => !a.ok)?.error || "no results",
    };
  } catch (error) {
    return { ok: false, ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) };
  }
});


global.__lopsterReadProviderConfig = async () => {
  try {
    return await readProviderConfig();
  } catch {
    return null;
  }
};


/**
 * Runner v1 (M17/D2): сервис действий отвечает конвертом `{ok, data}` / `{ok, error:{code,message}}`,
 * а окно ждёт прежний плоский `{ok, ...payload}`. Разворачиваем здесь, чтобы имена каналов
 * и существующие поля не менялись (`ok`, `runner`, `report`, `deleted`, …).
 */
function runnerActionReply(result, fallbackError) {
  if (!result || typeof result !== "object") return { ok: true };
  if (result.ok === false) {
    const failure = result.error && typeof result.error === "object" ? result.error : null;
    const reply = {
      ok: false,
      error:
        (failure && failure.message) ||
        (typeof result.error === "string" && result.error.trim()) ||
        fallbackError ||
        "Не удалось выполнить действие",
    };
    if (failure && failure.code) reply.code = failure.code;
    if (failure && failure.details) reply.details = failure.details;
    return reply;
  }
  const data = result.data && typeof result.data === "object" && !Array.isArray(result.data) ? result.data : {};
  const reply = { ...data, ok: data.ok !== false };
  if (reply.ok === false && !reply.error) {
    reply.error = reply.message || fallbackError || "Не удалось выполнить действие";
  }
  return reply;
}


ipcMain.handle("runner:list", async () => {
  try {
    const runners = await runnerEngine.listRunners();
    return { ok: true, runners };
  } catch (error) {
    return { ok: false, error: error?.message || String(error), runners: [] };
  }
});


ipcMain.handle("runner:get", async (_event, id) => {
  try {
    const runner = await runnerEngine.getRunner(id);
    if (!runner) return { ok: false, error: "not found" };
    return { ok: true, runner };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:create", async (event, input = {}) => {
  try {
    // Контекст окна нужен сервису для `useCurrentFolder` (rootPath/projectName текущей папки).
    const sender = event && event.sender ? event.sender : null;
    const result = await runnerActions.create(input || {}, {
      rootPath: (sender && sender.lopsterRootPath) || null,
      projectName: (sender && sender.lopsterProjectName) || null,
    });
    return runnerActionReply(result, "Не удалось создать задачу");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:update", async (_event, id, patch = {}) => {
  try {
    return runnerActionReply(await runnerActions.update(id, patch || {}), "Не удалось сохранить задачу");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:delete", async (_event, id, opts) => {
  try {
    // Без opts (или `{hard:false}`) — soft-delete в `runners/.trash` (M7); `{hard:true}` — навсегда.
    const options = opts && typeof opts === "object" && !Array.isArray(opts) ? opts : {};
    return runnerActionReply(await runnerActions.delete(id, options), "Не удалось удалить задачу");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});
module.exports = { runnerActionReply };
