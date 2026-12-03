const { contextBridge, ipcRenderer, webUtils } = require("electron");

// Skills v1 (spec M7): the additive skills channels always receive ONE object
// argument, never positional values. These helpers keep older callers alive —
// a bare slug / job-id string is wrapped into the object shape — and never
// change the payload of the methods that already exist below.
const skillsObjectArg = (input) =>
  input && typeof input === "object" && !Array.isArray(input) ? input : {};

const skillsSlugArg = (input) =>
  typeof input === "string" ? { slug: input } : skillsObjectArg(input);

const skillsJobIdArg = (input) => {
  if (typeof input === "string") return { jobId: input };
  const object = skillsObjectArg(input);
  const jobId = [object.jobId, object.installId, object.id].find(
    (value) => typeof value === "string" && value.trim()
  );
  return { ...object, jobId: jobId || "" };
};

contextBridge.exposeInMainWorld("lopster", {
  // Git for the chat shell: status badge, popover details, safe actions.
  gitStatus: (rootPath) => ipcRenderer.invoke("git:status", rootPath || null),
  gitDetails: (rootPath, options) =>
    ipcRenderer.invoke("git:details", rootPath || null, options || {}),
  gitAction: (rootPath, action, payload) =>
    ipcRenderer.invoke("git:action", rootPath || null, action, payload || {}),
  gitAutoCommit: (rootPath, options) =>
    ipcRenderer.invoke("git:autocommit", rootPath || null, options || {}),
  gitAutoPush: (rootPath) => ipcRenderer.invoke("git:autopush", rootPath || null),
  // UserData backup / transfer — everything the app stores, packed as one ZIP.
  userDataExport: () => ipcRenderer.invoke("userData:export"),
  userDataImport: () => ipcRenderer.invoke("userData:import"),
  appRelaunch: () => ipcRenderer.invoke("app:relaunch"),
  // Web Engine: per-chat URL binding, localhost probing, clipboard write.
  webEngineGetBinding: (chatKey) => ipcRenderer.invoke("webengine:getBinding", chatKey || ""),
  webEngineSetBinding: (chatKey, url) => ipcRenderer.invoke("webengine:setBinding", chatKey || "", url),
  webEngineProbeLocalhost: (rootPath) => ipcRenderer.invoke("webengine:probeLocalhost", rootPath || null),
  webEngineCopyText: (text) => ipcRenderer.invoke("webengine:copyText", text || ""),
  webEngineCaptureScreenshot: (webContentsId) => ipcRenderer.invoke("webengine:captureScreenshot", webContentsId),
  webEngineClearCache: () => ipcRenderer.invoke("webengine:clearCache"),
  // Omniscout — deep-research transcripts (own disk store, own tab).
  omniscoutList: () => ipcRenderer.invoke("omniscout:list"),
  omniscoutLoad: (id) => ipcRenderer.invoke("omniscout:load", id || ""),
  omniscoutSave: (thread) => ipcRenderer.invoke("omniscout:save", thread || {}),
  omniscoutDelete: (id) => ipcRenderer.invoke("omniscout:delete", id || ""),
  omniscoutSetActive: (id) => ipcRenderer.invoke("omniscout:active", id || null),
  omniscoutTorStatus: (options) => ipcRenderer.invoke("omniscout:torStatus", options || {}),
  omniscoutTorStart: () => ipcRenderer.invoke("omniscout:torStart"),
  // Setup tab — main process detects / downloads / installs runtimes and tools.
  setupScan: () => ipcRenderer.invoke("setup:scan"),
  setupInstall: (id) => ipcRenderer.invoke("setup:install", id),
  setupInstallAll: () => ipcRenderer.invoke("setup:installAll"),
  setupCancel: (id) => ipcRenderer.invoke("setup:cancel", id),
  setupState: () => ipcRenderer.invoke("setup:state"),
  setupOpenManual: (id) => ipcRenderer.invoke("setup:openManual", id),
  setupOpenDownloads: () => ipcRenderer.invoke("setup:openDownloads"),
  onSetupProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("setup:progress", listener);
    return () => ipcRenderer.removeListener("setup:progress", listener);
  },
  // MultiIDE layout (workspaces + their chat panels) — disk-backed JSON store.
  multiIdeLoadState: () => ipcRenderer.invoke("multiide:loadState"),
  multiIdeSaveState: (patch) => ipcRenderer.invoke("multiide:saveState", patch || {}),
  multiIdeLoadStateSync: () => ipcRenderer.sendSync("multiide:loadStateSync"),
  multiIdeSaveStateSync: (patch) => ipcRenderer.sendSync("multiide:saveStateSync", patch || {}),
  // Ctrl+H pressed while a <webview> had focus — the shell opens its switcher.
  onOpenChatSwitcher: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("chat:switcher-toggle", listener);
    return () => ipcRenderer.removeListener("chat:switcher-toggle", listener);
  },
  // Ctrl+Shift+W pressed inside a <webview> — fold the media dock away.
  onFoldWebDock: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("web:dock-fold", listener);
    return () => ipcRenderer.removeListener("web:dock-fold", listener);
  },
  // Workspace hotkeys routed from the main process (Ctrl/Cmd+1…9, Ctrl+P,
  // Ctrl+,, Ctrl+`) — works even while the terminal/webview owns the keyboard.
  onShellHotkey: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on("shell:hotkey", listener);
    return () => ipcRenderer.removeListener("shell:hotkey", listener);
  },
  readProviderConfig: () => ipcRenderer.invoke("config:read"),
  writeProviderConfig: (config) => ipcRenderer.invoke("config:write", config),
  readWebSearchConfig: () => ipcRenderer.invoke("websearch:read"),
  writeWebSearchConfig: (config) => ipcRenderer.invoke("websearch:write", config),
  testWebSearch: (engine) => ipcRenderer.invoke("websearch:test", engine),
  listRunners: () => ipcRenderer.invoke("runner:list"),
  getRunner: (id) => ipcRenderer.invoke("runner:get", id),
  createRunner: (input) => ipcRenderer.invoke("runner:create", input || {}),
  updateRunner: (id, patch) => ipcRenderer.invoke("runner:update", id, patch || {}),
  // Second argument is optional: `{ hard: true }` asks for a permanent delete,
  // anything else (or no argument at all — the old call shape) stays a soft
  // delete into `runners/.trash` (spec M7, backward compatible).
  // `entryName` (запись корзины `<id>-<ts>`) пробрасывается только вместе с `hard:true`:
  // main адресует такую запись по имени. Пустая/нестроковая строка — payload без него.
  deleteRunner: (id, opts) => {
    const hard = Boolean(opts && typeof opts === "object" && opts.hard === true);
    const rawEntryName = hard ? opts.entryName : undefined;
    const entryName = typeof rawEntryName === "string" ? rawEntryName.trim() : "";
    const options = opts && typeof opts === "object" ? (entryName ? { hard, entryName } : { hard }) : {};
    return ipcRenderer.invoke("runner:delete", id, options);
  },
  runRunner: (id, opts) => ipcRenderer.invoke("runner:run", id, opts || {}),
  stopRunner: (id) => ipcRenderer.invoke("runner:stop", id),
  listRunnerReports: (opts) => ipcRenderer.invoke("runner:reports:list", opts || {}),
  getRunnerReport: (runnerId, reportId) =>
    ipcRenderer.invoke("runner:reports:get", runnerId, reportId),
  deleteRunnerReport: (runnerId, reportId) =>
    ipcRenderer.invoke("runner:reports:delete", runnerId, reportId),
  // ---- Runner v1: trash / restore / hidden reports / logs (additive) ----
  listDeletedRunners: () => ipcRenderer.invoke("runner:trash:list"),
  restoreRunner: (id) => ipcRenderer.invoke("runner:restore", id),
  hideRunnerReport: (runnerId, reportId) =>
    ipcRenderer.invoke("runner:reports:hide", runnerId, reportId),
  unhideRunnerReport: (runnerId, reportId) =>
    ipcRenderer.invoke("runner:reports:unhide", runnerId, reportId),
  openRunnerLogs: () => ipcRenderer.invoke("runner:openLogs"),
  onRunnersChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("runner:changed", listener);
    return () => ipcRenderer.removeListener("runner:changed", listener);
  },
  onRunnerReportChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("runner:report-changed", listener);
    return () => ipcRenderer.removeListener("runner:report-changed", listener);
  },
  onRunnerStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("runner:status", listener);
    return () => ipcRenderer.removeListener("runner:status", listener);
  },
  onRunnerProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("runner:progress", listener);
    return () => ipcRenderer.removeListener("runner:progress", listener);
  },
  onRunnerOpenSendModal: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on("runner:open-send", listener);
    return () => ipcRenderer.removeListener("runner:open-send", listener);
  },
  newWindow: () => ipcRenderer.invoke("window:new"),
  introReady: () => ipcRenderer.send("intro:ready"),
  finishIntro: () => ipcRenderer.send("intro:finished"),
  openProxySubview: (view) => ipcRenderer.invoke("proxy:openSubview", view),
  sendChatRequest: (request) => ipcRenderer.invoke("chat:send", request),
  updateIdeRuntimeContext: (context) => ipcRenderer.invoke("ide:runtimeContext", context || {}),
  runMiniAgent: (request) => ipcRenderer.invoke("miniagent:run", request),
  inlineHintSuggest: (request) => ipcRenderer.invoke("inline-hint:suggest", request || {}),
  getModelLimits: (modelId) => ipcRenderer.invoke("model:limits", modelId),
  stopGeneration: (sessionId) => ipcRenderer.invoke("chat:stop", sessionId || null),
  listRunningChatSessions: (kind) => ipcRenderer.invoke("chat:runningSessions", kind || null),
  answerUser: (payload) => ipcRenderer.invoke("agent:answerUser", payload),
  notifyAgentComplete: (payload) => ipcRenderer.invoke("agent:notifyComplete", payload),
  compactChat: (request) => ipcRenderer.invoke("chat:compact", request),
  loadChatSession: (rootPath, sessionId) => ipcRenderer.invoke("memory:loadSession", rootPath, sessionId),
  listChatSessions: (rootPath) => ipcRenderer.invoke("memory:listSessions", rootPath),
  listChatSessionsPage: (rootPath, options) =>
    ipcRenderer.invoke("memory:listSessionsPage", rootPath, options || {}),
  createChatSession: (rootPath, options) => ipcRenderer.invoke("memory:createSession", rootPath, options || {}),
  listChatBookmarks: () => ipcRenderer.invoke("memory:listChatBookmarks"),
  saveChatBookmark: (bookmark) => ipcRenderer.invoke("memory:saveChatBookmark", bookmark),
  deleteChatBookmark: (bookmarkId) => ipcRenderer.invoke("memory:deleteChatBookmark", bookmarkId),
  exportChatArchive: (rootPath, items) => ipcRenderer.invoke("memory:exportChatArchive", rootPath || null, items || []),
  importChatArchive: (rootPath) => ipcRenderer.invoke("memory:importChatArchive", rootPath || null),
  copyChatSession: (rootPath, sessionId) => ipcRenderer.invoke("memory:copySession", rootPath, sessionId),
  pasteChatSession: (rootPath) => ipcRenderer.invoke("memory:pasteSession", rootPath),
  duplicateChatSession: (rootPath, sourceSessionId, options) =>
    ipcRenderer.invoke("memory:duplicateSession", rootPath, sourceSessionId, options || {}),
  deleteChatSession: (rootPath, sessionId) => ipcRenderer.invoke("memory:deleteSession", rootPath, sessionId),
  updateChatSessionMeta: (rootPath, sessionId, patch) =>
    ipcRenderer.invoke("memory:updateSessionMeta", rootPath, sessionId, patch || {}),
  getChatScrollState: (rootPath, sessionId) =>
    ipcRenderer.invoke("memory:getChatScroll", rootPath, sessionId),
  saveChatScrollState: (rootPath, sessionId, position) =>
    ipcRenderer.invoke("memory:saveChatScroll", rootPath, sessionId, position || {}),
  clearChatSessionTranscript: (rootPath, sessionId, options) =>
    ipcRenderer.invoke("memory:clearSessionTranscript", rootPath, sessionId, options || {}),
  // Skills: SKILL.md library under <userData>/skills (install from git, enable,
  // remove, browse files). Progress arrives on skills:progress; the returned
  // unsubscribe function must be called when the view unmounts.
  // `skillsList({agentId})` also answers that agent's `catalog` block (M13/A18);
  // a missing argument is forwarded as `{}`, which main reads as "no agent".
  skillsList: (input) => ipcRenderer.invoke("skills:list", skillsObjectArg(input)),
  skillsGet: (slug) => ipcRenderer.invoke("skills:get", slug),
  skillsFile: (slug, relPath) => ipcRenderer.invoke("skills:file", slug, relPath),
  skillsTree: (slug) => ipcRenderer.invoke("skills:tree", slug),
  skillsInstall: (input) => ipcRenderer.invoke("skills:install", input || {}),
  skillsInstallCancel: (input) => ipcRenderer.invoke("skills:installCancel", skillsJobIdArg(input)),
  skillsRemove: (slug) => ipcRenderer.invoke("skills:remove", slug),
  skillsToggle: (slug, enabled) => ipcRenderer.invoke("skills:toggle", slug, enabled),
  skillsOpenFolder: (slug) => ipcRenderer.invoke("skills:openFolder", slug || ""),
  skillsGitCheck: () => ipcRenderer.invoke("skills:gitCheck"),
  skillsScout: (input) => ipcRenderer.invoke("skills:scout", input || {}),
  skillsSearch: (input) => ipcRenderer.invoke("skills:search", skillsObjectArg(input)),
  skillsMention: (input) => ipcRenderer.invoke("skills:mention", skillsObjectArg(input)),
  readGlobalMemorySettings: () => ipcRenderer.invoke("globalMemory:readSettings"),
  writeGlobalMemorySettings: (patch) => ipcRenderer.invoke("globalMemory:writeSettings", patch || {}),
  globalMemoryStats: () => ipcRenderer.invoke("globalMemory:stats"),
  globalMemoryGraph: () => ipcRenderer.invoke("globalMemory:graph"),
  openGlobalMemoryFolder: () => ipcRenderer.invoke("globalMemory:openFolder"),
  onSkillsProgress: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on("skills:progress", listener);
    return () => ipcRenderer.removeListener("skills:progress", listener);
  },
  // Skills v1 (spec M7) — additive channels, object-shaped argument only:
  //   skillsInstallCommit   {jobId, enable}                 → skills:installCommit
  //   skillsImportFolder    {jobId?}                        → skills:importFolder
  //   skillsPreviewLock     {action:'open'|'close', slug}   → skills:previewLock
  //   skillsPreviewFile     {jobId, relPath}                → skills:previewFile
  //   skillsAddToIndex      {slug}                          → skills:addToIndex
  //   skillsRemoveRecord    {slug}                          → skills:removeRecord
  // The service behind them lands in a following wave; until then main answers a
  // typed error instead of throwing "No handler registered".
  skillsInstallCommit: (input) => {
    const object = skillsObjectArg(input);
    return ipcRenderer.invoke("skills:installCommit", {
      ...object,
      jobId: typeof object.jobId === "string" ? object.jobId : "",
      // No auto-enable: an explicit `true` is the only way to enable (M8).
      enable: object.enable === true,
    });
  },
  skillsImportFolder: (input) => ipcRenderer.invoke("skills:importFolder", skillsObjectArg(input)),
  skillsPreviewLock: (input) => ipcRenderer.invoke("skills:previewLock", skillsObjectArg(input)),
  skillsPreviewFile: (input) => ipcRenderer.invoke("skills:previewFile", skillsObjectArg(input)),
  skillsAddToIndex: (input) => ipcRenderer.invoke("skills:addToIndex", skillsSlugArg(input)),
  skillsRemoveRecord: (input) => ipcRenderer.invoke("skills:removeRecord", skillsSlugArg(input)),
  // Dev Inspector — «мышка» в верхней панели. Свои каналы, отдельно от чата:
  // настройки (модель по умолчанию + подключённые скиллы), поиск исходников
  // выбранного элемента, скриншот ИМЕННО элемента и микрo-агент правки.
  devInspectSettingsGet: () => ipcRenderer.invoke("devinspect:settings:get"),
  devInspectSettingsSet: (patch) => ipcRenderer.invoke("devinspect:settings:set", patch || {}),
  devInspectLocate: (input) => ipcRenderer.invoke("devinspect:locate", input || {}),
  devInspectCapture: (rect) => ipcRenderer.invoke("devinspect:capture", rect || {}),
  devInspectRun: (input) => ipcRenderer.invoke("devinspect:run", input || {}),
  devInspectStop: (requestId) => ipcRenderer.invoke("devinspect:stop", requestId || ""),
  onDevInspectProgress: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on("devinspect:progress", listener);
    return () => ipcRenderer.removeListener("devinspect:progress", listener);
  },
  promptsList: () => ipcRenderer.invoke("prompts:list"),
  promptsCreate: (input) => ipcRenderer.invoke("prompts:create", input || {}),
  promptsUpdate: (id, patch) => ipcRenderer.invoke("prompts:update", id, patch || {}),
  promptsDelete: (id) => ipcRenderer.invoke("prompts:delete", id),
  promptsCopy: (id) => ipcRenderer.invoke("prompts:copy", id),
  onPromptsChanged: (callback) => {
    const listener = (_event, payload) => callback(payload || { type: "changed" });
    ipcRenderer.on("prompts:changed", listener);
    return () => ipcRenderer.removeListener("prompts:changed", listener);
  },
  pathForFile: (file) => {
    try {
      return file ? webUtils.getPathForFile(file) : "";
    } catch {
      return "";
    }
  },

		  estimateContextTokens: (rootPath, projectName, panelId) => ipcRenderer.invoke("context:estimateTokens", rootPath, projectName, panelId || ""),

			  listMcpServers: () => ipcRenderer.invoke("mcp:list"),
  addMcpServer: (input) => ipcRenderer.invoke("mcp:add", input || {}),
  updateMcpServer: (id, patch) => ipcRenderer.invoke("mcp:update", id, patch || {}),
  removeMcpServer: (id) => ipcRenderer.invoke("mcp:remove", id),
  connectMcpServer: (id) => ipcRenderer.invoke("mcp:connect", id),
  disconnectMcpServer: (id) => ipcRenderer.invoke("mcp:disconnect", id),
  refreshMcpServer: (id) => ipcRenderer.invoke("mcp:refresh", id),
  inspectMcpServer: (id) => ipcRenderer.invoke("mcp:inspect", id),
  importMcpConfig: (config, options) => ipcRenderer.invoke("mcp:import", config, options || {}),
  searchMcpRegistry: (options) => ipcRenderer.invoke("mcp:registrySearch", options || {}),
  installMcpRegistry: (server, overrides) => ipcRenderer.invoke("mcp:registryInstall", server, overrides || {}),
  listProjectMcp: (rootPath) => ipcRenderer.invoke("mcp:projectList", rootPath || null),
  mcpWorkspaceRoot: () => ipcRenderer.invoke("mcp:workspaceRoot"),
  setProjectMcp: (rootPath, serverId, enabled) => ipcRenderer.invoke("mcp:projectSet", rootPath || null, serverId, enabled === true),
  onMcpChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("mcp:changed", listener);
    return () => ipcRenderer.removeListener("mcp:changed", listener);
  },

	  readInstructions: (rootPath, panelId) => ipcRenderer.invoke("instructions:read", rootPath, panelId || null),
  saveGlobalInstructions: (content) => ipcRenderer.invoke("instructions:saveGlobal", content),
  saveProjectInstructions: (rootPath, content) => ipcRenderer.invoke("instructions:saveProject", rootPath, content),
  /** Isolated project instructions for one chat panel (enabled by the modal lever). */
  savePanelInstructions: (rootPath, panelId, content, isolated) =>
    ipcRenderer.invoke("instructions:savePanel", rootPath, panelId, content, isolated !== false),

  /** Push a queued message into the session's running turn (agent sees it next step). */
  injectChatMessage: (sessionId, item) => ipcRenderer.invoke("chat:inject", sessionId, item),
  /** Every tool a chat can use (builtin + MCP of rootPath). */
  listToolCatalog: (rootPath) => ipcRenderer.invoke("tools:catalog", rootPath || null),
  readAutoInsertStore: () => ipcRenderer.invoke("autoInsert:read"),
  saveAutoInsert: (data) => ipcRenderer.invoke("autoInsert:save", data),
  /** Every accepted auto-insert write is pushed here so all chats stay in sync. */
  onAutoInsertChanged: (callback) => {
    const listener = (_event, payload) => callback(payload || null);
    ipcRenderer.on("autoInsert:changed", listener);
    return () => ipcRenderer.removeListener("autoInsert:changed", listener);
  },

  readWorkClock: () => ipcRenderer.invoke("workClock:read"),
  updateWorkClock: (input) => ipcRenderer.invoke("workClock:update", input || {}),
  onWorkClockChanged: (callback) => {
    const listener = (_event, clock) => callback(clock || null);
    ipcRenderer.on("workClock:changed", listener);
    return () => ipcRenderer.removeListener("workClock:changed", listener);
  },

  onDeskPrompt: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on("desk:prompt", listener);
    return () => ipcRenderer.removeListener("desk:prompt", listener);
  },
  onDeskClear: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("desk:clear", listener);
    return () => ipcRenderer.removeListener("desk:clear", listener);
  },
  deskReply: (payload) => {
    try {
      fetch("http://127.0.0.1:47741/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {}),
      }).catch(() => {});
    } catch { /* wallpaper bridge is optional */ }
  },
  onAgentProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("agent:progress", listener);
    return () => ipcRenderer.removeListener("agent:progress", listener);
  },
  getWorkTimer: () => ipcRenderer.invoke("worktimer:get"),
  getBackgroundTasks: (sessionId) => ipcRenderer.invoke("bgterm:list", sessionId || null),
  killBackgroundTask: (id) => ipcRenderer.invoke("bgterm:kill", id),
  onBackgroundTasksChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("bgterm:changed", listener);
    return () => ipcRenderer.removeListener("bgterm:changed", listener);
  },
  onAgentRunState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("agent:run-state", listener);
    return () => ipcRenderer.removeListener("agent:run-state", listener);
  },
  onPlayAgentCompleteSound: (callback) => {
    const listener = (_event, soundUrl) => callback(soundUrl);
    ipcRenderer.on("agent:playCompleteSound", listener);
    return () => ipcRenderer.removeListener("agent:playCompleteSound", listener);
  },
  openFolder: () => ipcRenderer.invoke("folder:open"),
  readFolder: (rootPath) => ipcRenderer.invoke("folder:read", rootPath),
  searchProject: (rootPath, query) => ipcRenderer.invoke("project:search", rootPath, query),
  readFile: (filePath) => ipcRenderer.invoke("file:read", filePath),
  readMediaFile: (filePath) => ipcRenderer.invoke("file:readMedia", filePath),
  writeFile: (filePath, content) => ipcRenderer.invoke("file:write", filePath, content),
  createFile: (parentPath, name) => ipcRenderer.invoke("file:create", parentPath, name),
  createFolder: (parentPath, name) => ipcRenderer.invoke("folder:create", parentPath, name),
  deletePath: (targetPath) => ipcRenderer.invoke("path:delete", targetPath),
  movePath: (sourcePath, targetFolderPath) => ipcRenderer.invoke("path:move", sourcePath, targetFolderPath),
  proxyGetConfig: () => ipcRenderer.invoke("proxy:getConfig"),
  proxySaveConfig: (patch) => ipcRenderer.invoke("proxy:saveConfig", patch),
  proxyStart: (opts) => ipcRenderer.invoke("proxy:start", opts || {}),
  proxyStop: () => ipcRenderer.invoke("proxy:stop"),
  proxyStatus: () => ipcRenderer.invoke("proxy:status"),
  proxyNgrokStatus: () => ipcRenderer.invoke("proxy:ngrokStatus"),
  proxyNgrokRestart: () => ipcRenderer.invoke("proxy:ngrokRestart"),
  localAgentGetConfig: () => ipcRenderer.invoke("localAgent:getConfig"),
  localAgentSetDir: (dir) => ipcRenderer.invoke("localAgent:setDir", dir),
  localAgentPickDir: () => ipcRenderer.invoke("localAgent:pickDir"),
  localAgentStatus: () => ipcRenderer.invoke("localAgent:status"),
  localAgentCloudflared: () => ipcRenderer.invoke("localAgent:cloudflared"),
  localAgentInstallCloudflared: () => ipcRenderer.invoke("localAgent:installCloudflared"),
  onLocalAgentCloudflaredProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("localAgent:cloudflaredProgress", listener);
    return () => ipcRenderer.removeListener("localAgent:cloudflaredProgress", listener);
  },
  onLocalAgentProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("localAgent:progress", listener);
    return () => ipcRenderer.removeListener("localAgent:progress", listener);
  },
  localAgentStart: () => ipcRenderer.invoke("localAgent:start"),
  localAgentStop: () => ipcRenderer.invoke("localAgent:stop"),
  localAgentOauthStart: () => ipcRenderer.invoke("localAgent:oauthStart"),
  localAgentOauthStop: () => ipcRenderer.invoke("localAgent:oauthStop"),
  localAgentOauthConfig: (patch) => ipcRenderer.invoke("localAgent:oauthConfig", patch || {}),
  localAgentSetNgrokToken: (token) => ipcRenderer.invoke("localAgent:setNgrokToken", token),
  localAgentSetNgrokDomain: (domain) => ipcRenderer.invoke("localAgent:setNgrokDomain", domain),
  proxyCreateKey: (label, limits) => ipcRenderer.invoke("proxy:createKey", label, limits || null),
  proxyDeleteKey: (keyId) => ipcRenderer.invoke("proxy:deleteKey", keyId),
  proxyToggleKey: (keyId, enabled) => ipcRenderer.invoke("proxy:toggleKey", keyId, enabled),
  proxyUpdateKey: (keyId, patch) => ipcRenderer.invoke("proxy:updateKey", keyId, patch || {}),
  proxyKeyUsage: () => ipcRenderer.invoke("proxy:keyUsage"),
  proxyResetKeyUsage: (keyId) => ipcRenderer.invoke("proxy:resetKeyUsage", keyId),
  proxyListProviders: () => ipcRenderer.invoke("proxy:listProviders"),
  proxyAddCustomProvider: (input) => ipcRenderer.invoke("proxy:addCustomProvider", input || {}),
  proxyUpdateCustomProvider: (input) =>
    ipcRenderer.invoke("proxy:updateCustomProvider", input || {}),
  proxyDeleteCustomProvider: (providerId) =>
    ipcRenderer.invoke("proxy:deleteCustomProvider", providerId),
  proxyUpsertConnection: (input) => ipcRenderer.invoke("proxy:upsertConnection", input),
  proxyDeleteConnection: (id) => ipcRenderer.invoke("proxy:deleteConnection", id),
  proxyAddApiKeyAccount: (input) => ipcRenderer.invoke("proxy:addApiKeyAccount", input),
  proxyDeleteAccount: (id) => ipcRenderer.invoke("proxy:deleteAccount", id),
  proxyRefreshUsage: (accountId) => ipcRenderer.invoke("proxy:refreshUsage", accountId || null),
  proxyGetUsageStats: () => ipcRenderer.invoke("proxy:getUsageStats"),
  proxyTraffic: () => ipcRenderer.invoke("proxy:traffic"),
  proxyResetUsageStats: () => ipcRenderer.invoke("proxy:resetUsageStats"),
  proxyClearAccountQuota: (accountId) => ipcRenderer.invoke("proxy:clearAccountQuota", accountId),
  proxyRoutingStatus: () => ipcRenderer.invoke("proxy:routingStatus"),
  proxyListModels: (opts) => ipcRenderer.invoke("proxy:listModels", opts || {}),
  proxyServedModels: () => ipcRenderer.invoke("proxy:servedModels"),
  proxyAddModel: (input) => ipcRenderer.invoke("proxy:addModel", input || {}),
  proxyRemoveModel: (input) => ipcRenderer.invoke("proxy:removeModel", input || {}),
  proxyImportGrokCli: () => ipcRenderer.invoke("proxy:importGrokCli"),
  proxyImportGrokTxt: (input) => ipcRenderer.invoke("proxy:importGrokTxt", input || {}),
  proxyImportGrokTxtFile: () => ipcRenderer.invoke("proxy:importGrokTxtFile"),
  proxyImportGeminiCli: () => ipcRenderer.invoke("proxy:importGeminiCli"),
  proxySetGeminiCliProject: (input) =>
    ipcRenderer.invoke("proxy:setGeminiCliProject", input || {}),
  proxyGrokOauthStart: () => ipcRenderer.invoke("proxy:grokOauthStart"),
  proxyAntigravityOauthStart: () => ipcRenderer.invoke("proxy:antigravityOauthStart"),
  proxyGeminiCliOauthStart: () => ipcRenderer.invoke("proxy:geminiCliOauthStart"),
  proxyClaudeCodeOauthStart: () => ipcRenderer.invoke("proxy:claudeCodeOauthStart"),
  proxyClaudeCodeOauthComplete: (input) =>
    ipcRenderer.invoke("proxy:claudeCodeOauthComplete", input || {}),
  proxyImportClaudeCodeCli: () => ipcRenderer.invoke("proxy:importClaudeCodeCli"),
  proxyImportClaudeCodeJson: (text) => ipcRenderer.invoke("proxy:importClaudeCodeJson", text || ""),
  proxyKiroOauthStart: (opts) => ipcRenderer.invoke("proxy:kiroOauthStart", opts || {}),
  proxyImportKiroToken: (input) => ipcRenderer.invoke("proxy:importKiroToken", input || {}),
  proxyImportKiroCli: () => ipcRenderer.invoke("proxy:importKiroCli"),
  proxyImportOauthToken: (input) => ipcRenderer.invoke("proxy:importOauthToken", input || {}),
  proxyImportOauthTokens: (input) => ipcRenderer.invoke("proxy:importOauthTokens", input || {}),
  proxyImportOauthTokensFile: (input) => ipcRenderer.invoke("proxy:importOauthTokensFile", input || {}),
  proxyOauthStart: (providerId) => ipcRenderer.invoke("proxy:oauthStart", providerId || "openai"),
  proxyOauthStatus: (sessionId) => ipcRenderer.invoke("proxy:oauthStatus", sessionId),
  proxyOauthCancel: (sessionId) => ipcRenderer.invoke("proxy:oauthCancel", sessionId),
  proxySetRoute: (model, route) => ipcRenderer.invoke("proxy:setRoute", model, route),
  onProxyLog: (callback) => {
    // Main process batches high-frequency proxy logs (proxy:log/batch). A single
    // log arrives as {entry}, a batch as {entries}. Callback receives the batch
    // array when present, else the single entry — renderer decides what to append.
    const listener = (_event, payload) => {
      if (payload && Array.isArray(payload.entries)) callback({ batch: payload.entries });
      else callback(payload && "entry" in payload ? payload.entry : payload);
    };
    ipcRenderer.on("proxy:log", listener);
    ipcRenderer.on("proxy:log/batch", listener);
    return () => {
      ipcRenderer.removeListener("proxy:log", listener);
      ipcRenderer.removeListener("proxy:log/batch", listener);
    };
  },
  onProxyOauth: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("proxy:oauth", listener);
    return () => ipcRenderer.removeListener("proxy:oauth", listener);
  },
  onProxyConfig: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("proxy:config", listener);
    return () => ipcRenderer.removeListener("proxy:config", listener);
  },
  onProxyUsage: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("proxy:usage", listener);
    return () => ipcRenderer.removeListener("proxy:usage", listener);
  },

  openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),

  minimize: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("window:toggleMaximize"),
  close: () => ipcRenderer.invoke("window:close"),
  openModeWindow: (modeId, title) => ipcRenderer.invoke("window:openMode", modeId, title),
  listOpenModeWindows: () => ipcRenderer.invoke("window:listOpenModes"),
  focusHubWindow: () => ipcRenderer.invoke("window:focusHub"),
  onOpenModeWindowsChanged: (callback) => {
    const listener = (_event, modes) => callback(Array.isArray(modes) ? modes : []);
    ipcRenderer.on("window:openModesChanged", listener);
    return () => ipcRenderer.removeListener("window:openModesChanged", listener);
  },

  // ── Cli-fast station (9x3 terminals + 36 CLI agents installer) ─────────
  cliFastGetState: () => ipcRenderer.invoke("clifast:getState"),
  cliFastEnsure: (id, cols, rows) => ipcRenderer.invoke("clifast:ensure", id, cols, rows),
  cliFastInput: (id, data) => ipcRenderer.send("clifast:input", { id, data }),
  cliFastResize: (id, cols, rows) => ipcRenderer.send("clifast:resize", { id, cols, rows }),
  cliFastCreate: (options) => ipcRenderer.invoke("clifast:create", options || {}),
  cliFastRemove: (id) => ipcRenderer.invoke("clifast:remove", id),
  cliFastReorder: (ids, workspaceId) => ipcRenderer.invoke("clifast:reorder", ids, workspaceId),
  cliFastRename: (id, title) => ipcRenderer.invoke("clifast:rename", id, title),
  cliFastSetCwd: (id, cwd) => ipcRenderer.invoke("clifast:setCwd", id, cwd),
  cliFastClear: (id) => ipcRenderer.invoke("clifast:clear", id),
  cliFastRestart: (id) => ipcRenderer.invoke("clifast:restart", id),
  cliFastResetGrid: (count, workspaceId) => ipcRenderer.invoke("clifast:resetGrid", count, workspaceId),
  cliFastSetActiveWorkspace: (wsId) => ipcRenderer.invoke("clifast:setActiveWorkspace", wsId),
  cliFastCreateWorkspace: (name) => ipcRenderer.invoke("clifast:createWorkspace", name),
  cliFastRemoveWorkspace: (wsId) => ipcRenderer.invoke("clifast:removeWorkspace", wsId),
  cliFastRenameWorkspace: (wsId, name) => ipcRenderer.invoke("clifast:renameWorkspace", wsId, name),
  onCliFastData: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("clifast:data", listener);
    return () => ipcRenderer.removeListener("clifast:data", listener);
  },
  onCliFastExit: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("clifast:exit", listener);
    return () => ipcRenderer.removeListener("clifast:exit", listener);
  },
  onCliFastStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("clifast:status", listener);
    return () => ipcRenderer.removeListener("clifast:status", listener);
  },
  cliFastAgentsScan: () => ipcRenderer.invoke("clifast:agentsScan"),
  cliFastAgentsInstall: (ids) => ipcRenderer.invoke("clifast:agentsInstall", ids),
  cliFastAgentsInstallStatus: () => ipcRenderer.invoke("clifast:agentsInstallStatus"),
  cliFastAgentsCancelInstall: (agentId) => ipcRenderer.invoke("clifast:agentsCancelInstall", agentId || null),
  cliFastConfigsScanAll: () => ipcRenderer.invoke("clifast:configsScanAll"),
  cliFastConfigsFind: (agentId) => ipcRenderer.invoke("clifast:configsFind", agentId),
  cliFastConfigRead: (filePath) => ipcRenderer.invoke("clifast:configRead", filePath),
  cliFastConfigWrite: (filePath, content) => ipcRenderer.invoke("clifast:configWrite", filePath, content),
  onCliFastInstallProgress: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on("clifast:installProgress", listener);
    return () => ipcRenderer.removeListener("clifast:installProgress", listener);
  },
  getSystemMetrics: () => ipcRenderer.invoke("system:getMetrics"),
  getWorkerPoolStats: () => ipcRenderer.invoke("workerPool:stats"),
  usageGetSnapshot: () => ipcRenderer.invoke("usage:getSnapshot"),
  captureFullScreenshot: () => ipcRenderer.invoke("screenshot:captureFull"),
  sizeworkoutSnapshot: (workspaceId) => ipcRenderer.invoke("sizeworkout:snapshot", workspaceId || null),
  sizeworkoutUpdate: (input) => ipcRenderer.invoke("sizeworkout:update", input || {}),
  sizeworkoutReset: (workspaceId) => ipcRenderer.invoke("sizeworkout:reset", workspaceId || "default"),
  onSizeworkoutChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("sizeworkout:changed", listener);
    return () => ipcRenderer.removeListener("sizeworkout:changed", listener);
  },
  // ---- Профиль и локальная статистика (вкладка «Profile») ------------------
  profileGetSnapshot: (input) =>
    ipcRenderer.invoke(
      "profile:getSnapshot",
      typeof input === "string" ? input : { range: (input && (input.range || input.preset)) || null }
    ),
  profileSetNick: (input) => ipcRenderer.invoke("profile:setNick", input || {}),
  profileSetAsset: (input) => ipcRenderer.invoke("profile:setAsset", input || {}),
  profileClearAsset: (input) => ipcRenderer.invoke("profile:clearAsset", input || {}),
  profileSetFlags: (patch) => ipcRenderer.invoke("profile:setFlags", patch || {}),
  profileGetUiState: () => ipcRenderer.invoke("profile:getUiState"),
  profileSetUiState: (input) => ipcRenderer.invoke("profile:setUiState", input || {}),
  profileInitUiState: (input) => ipcRenderer.invoke("profile:initUiState", input || {}),
  // ---- Ядро: включённые/отключённые модули (userData/kernel-settings.json) --
  kernelSettingsGet: () => ipcRenderer.invoke("kernel:settings:get"),
  kernelSettingsSet: (patch) => ipcRenderer.invoke("kernel:settings:set", patch || {}),
  onProfileChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("profile:changed", listener);
    return () => ipcRenderer.removeListener("profile:changed", listener);
  },
  // ---- auto-update (GitHub Releases of youry-sh/ComposeVC) ------------------
  updateStatus: () => ipcRenderer.invoke("update:status"),
  updateCheck: () => ipcRenderer.invoke("update:check"),
  updateDownload: (options) => ipcRenderer.invoke("update:download", options || {}),
  updateInstall: () => ipcRenderer.invoke("update:install"),
  updateSetConfig: (patch) => ipcRenderer.invoke("update:set-config", patch || {}),
  updateOpenRelease: () => ipcRenderer.invoke("update:open-release"),
  onUpdateStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("update:status", listener);
    return () => ipcRenderer.removeListener("update:status", listener);
  },
  // ---- Hub settings ---------------------------------------------------------
  hubGetSettings: () => ipcRenderer.invoke("hub:getSettings"),
  hubUpdateSettings: (patch) => ipcRenderer.invoke("hub:updateSettings", patch || {}),
  // ---- Full App Telemetry ---------------------------------------------------
  telemetryGetFullStats: () => ipcRenderer.invoke("telemetry:getFullStats"),
  telemetryRecordModeOpen: (modeId) => ipcRenderer.invoke("telemetry:recordModeOpen", modeId || ""),
  telemetrySetBio: (bio) => ipcRenderer.invoke("telemetry:setBio", bio || ""),
  telemetryResetStats: () => ipcRenderer.invoke("telemetry:resetStats"),
  // ---- Studio (Video & Style Book Studio) -----------------------------------
  studio: {
    getBootstrap: () => ipcRenderer.invoke("studio:get-bootstrap"),
    listStyleBooks: () => ipcRenderer.invoke("studio:list-stylebooks"),
    inspectStyleBookFull: (bookId) => ipcRenderer.invoke("studio:inspect-stylebook-full", bookId),
    openStyleBookFolder: (bookId) => ipcRenderer.invoke("studio:open-stylebook-folder", bookId),
    getInstructions: (mode) => ipcRenderer.invoke("studio:get-instructions", mode),
    saveInstructions: (mode, content) => ipcRenderer.invoke("studio:save-instructions", { mode, content }),
    listProjects: () => ipcRenderer.invoke("studio:list-projects"),
    createProject: (payload) => ipcRenderer.invoke("studio:create-project", payload),
    updateProject: (projectId, patch) => ipcRenderer.invoke("studio:update-project", { projectId, patch }),
    setActiveProject: (projectId) => ipcRenderer.invoke("studio:set-active-project", projectId),
    deleteProject: (projectId) => ipcRenderer.invoke("studio:delete-project", projectId),
    selectWorkingDir: () => ipcRenderer.invoke("studio:select-working-dir"),
    importAssets: (workingDir, targetSubdir) => ipcRenderer.invoke("studio:import-assets", { workingDir, targetSubdir }),
    scanAssets: (workingDir) => ipcRenderer.invoke("studio:scan-assets", workingDir),
    renameAsset: (oldPath, newName) => ipcRenderer.invoke("studio:rename-asset", { oldPath, newName }),
    deleteAsset: (filePath) => ipcRenderer.invoke("studio:delete-asset", filePath),
    getTimeline: (projectId) => ipcRenderer.invoke("studio:get-timeline", projectId),
    saveTimeline: (projectId, timeline) => ipcRenderer.invoke("studio:save-timeline", { projectId, timeline }),
    getAnnotations: (projectId) => ipcRenderer.invoke("studio:get-annotations", projectId),
    saveAnnotations: (projectId, annotations) => ipcRenderer.invoke("studio:save-annotations", { projectId, annotations }),
    getVersions: (projectId) => ipcRenderer.invoke("studio:get-versions", projectId),
    addVersion: (projectId, version) => ipcRenderer.invoke("studio:add-version", { projectId, version }),
    probeMedia: (filePath) => ipcRenderer.invoke("studio:probe-media", filePath),
    ensurePreview: (filePath, projectId) => ipcRenderer.invoke("studio:ensure-preview", { filePath, projectId }),
    extractFrame: (payload) => ipcRenderer.invoke("studio:extract-frame", payload),
    extractFilmstrip: (payload) => ipcRenderer.invoke("studio:extract-filmstrip", payload),
    extractWaveform: (filePath, samplesCount) => ipcRenderer.invoke("studio:extract-waveform", { filePath, samplesCount }),
    processAudio: (payload) => ipcRenderer.invoke("studio:process-audio", payload),
    stripAudio: (inputPath, outputPath) => ipcRenderer.invoke("studio:strip-audio", { inputPath, outputPath }),
    renderVideo: (payload) => ipcRenderer.invoke("studio:render-video", payload),
    qaAudit: (filePath) => ipcRenderer.invoke("studio:qa-audit", filePath),
    detectHardware: (forceRefresh) => ipcRenderer.invoke("studio:detect-hardware", forceRefresh),
    listTasks: () => ipcRenderer.invoke("studio:list-tasks"),
    cancelTask: (taskId) => ipcRenderer.invoke("studio:cancel-task", taskId),
    mediaUrl: (filePath) => ipcRenderer.invoke("studio:media-url", filePath),
    watchWorkingDir: (dirPath) => ipcRenderer.invoke("studio:watch-working-dir", dirPath),
    onAssetsChanged: (callback) => {
      const listener = (_event, payload) => {
        if (typeof callback === "function") callback(payload);
      };
      ipcRenderer.on("studio:assets-changed", listener);
      return () => ipcRenderer.removeListener("studio:assets-changed", listener);
    },
    onTaskUpdate: (callback) => {
      const listener = (_event, payload) => {
        if (typeof callback === "function") callback(payload);
      };
      ipcRenderer.on("studio:task-update", listener);
      return () => ipcRenderer.removeListener("studio:task-update", listener);
    },
  },
});
