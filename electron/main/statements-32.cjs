const __cvcFile = require("node:path").resolve(__dirname, "../main.cjs");
const __cvcDir = require("node:path").dirname(__cvcFile);
const { ipcMain, toolLevers, app, resolveUserAnswer, BrowserWindow, path, showAgentToast, pathToFileURL } = require("./00-requires.cjs");
const { appName } = require("./app-root-path.cjs");
const { readProviderConfig, writeProviderConfig } = require("./default-provider-config.cjs");
const { normalizeContextLimit } = require("./normalize-ai-runtime-config.cjs");
const { resolveAutomaticModelLimits } = require("./find-catalog-model-row.cjs");
const { getMainWindow } = require("./main-window.cjs");
const { executeChatRequest } = require("./execute-chat-request.cjs");


ipcMain.handle("chat:send", async (event, request) => executeChatRequest(event, request));


ipcMain.handle("miniagent:run", async (event, request = {}) => {
  const runId =
    typeof request.runId === "string" && request.runId
      ? request.runId
      : `miniagent-${Date.now().toString(36)}`;
  return executeChatRequest(
    event,
    {
      modelId: request.modelId,
      messages: Array.isArray(request.messages) ? request.messages : [],
      rootPath: request.rootPath || null,
      projectName: request.projectName || null,
      sessionId: request.sessionId || null,
      agentMode: "lopster",
      reasoningEffort: request.reasoningEffort,
      panelId: request.panelId || null,
      systemPromptAppend: request.systemPromptAppend,
      excludeToolNames:
        request.excludeAllTools === true
          ? (
              await toolLevers.buildToolCatalog(
                app.getPath("userData"),
                request.rootPath || null
              )
            ).map((tool) => tool.name)
          : Array.isArray(request.excludeToolNames)
            ? request.excludeToolNames
            : undefined,
    },
    {
      persistSession: false,
      agentId: `miniagent:${runId}`,
      systemPromptOnly: request.systemPromptOnly === true,
    }
  );
});


ipcMain.handle("model:limits", async (_event, modelId) => {
  const config = await readProviderConfig();
  const model = config.models.find((item) => item.id === modelId);
  if (!model) return { context: null, output: null };
  const provider = config.providers.find((item) => item.id === model.providerId);
  if (!provider) return { context: normalizeContextLimit(model.contextLimit), output: model.outputLimit || null };

  const limits = await resolveAutomaticModelLimits(model, provider);
  const context = normalizeContextLimit(limits.context, model.contextLimit);
  const output = limits.output || model.outputLimit || null;
  const hasFreshLimits = limits.context != null && limits.context !== model.contextLimit;
  if (hasFreshLimits && (model.contextLimit !== context || (model.outputLimit || null) !== output)) {
    const models = config.models.map((item) =>
      item.id === model.id ? { ...item, contextLimit: context, outputLimit: output || undefined } : item
    );
    await writeProviderConfig({ ...config, models });
  }
  return { context, output };
});


ipcMain.handle("agent:answerUser", (_event, payload = {}) => {
  const id = payload.toolCallId || payload.id;
  if (!id) return { ok: false, error: "toolCallId is required" };
  return resolveUserAnswer(id, {
    answer: payload.answer,
    selected: payload.selected,
  });
});


ipcMain.handle("agent:notifyComplete", (event, payload = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const force = Boolean(payload.force);
  const isFocused = Boolean(win && !win.isDestroyed() && win.isFocused());
  if (isFocused && !force) return { shown: false, reason: "focused" };

  const body = String(payload.body || "Main agent finished working.");
  const soundPath = path.join(__cvcDir, "..", "logo", "notify-sms.wav");

  try {
    const focusMain = () => {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    };

    const theme = String(payload.theme || "mono");

    showAgentToast({
      appName,
      body,
      theme,
      anchorWin: win && !win.isDestroyed() ? win : getMainWindow(),
      onClick: focusMain,
    });

    if (win && !win.isDestroyed()) {
      win.webContents.send("agent:playCompleteSound", pathToFileURL(soundPath).toString());
      if (process.platform === "win32") {
        win.flashFrame(true);
        setTimeout(() => {
          if (!win.isDestroyed()) win.flashFrame(false);
        }, 5000);
      }
    }

    return { shown: true, mode: "custom-toast" };
  } catch (error) {
	    return { shown: false, reason: error instanceof Error ? error.message : "notify failed" };
	  }
	});
