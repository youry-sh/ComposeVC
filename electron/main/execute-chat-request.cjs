const { normalizeReasoningEffort, providerSupportsReasoningEffort, isRealUserMessage, contentPartsToText, usageStore, memory, app, chatSessions, buildSystemPromptWithCatalogs, toolLevers, THINKING_MAX_PROMPT, skillScout, agentPrompts, globalMemory, runAgentLoop, invalidateContextCache } = require("./00-requires.cjs");
const { ABSOLUTE_MAX_CONTEXT_TOKENS, isCyberFlagErrorText } = require("./app-root-path.cjs");
const { readProviderConfig, writeProviderConfig, broadcastTasksChanged } = require("./default-provider-config.cjs");
const { clampTokenSetting } = require("./normalize-token-counting-mode.cjs");
const { normalizeContextLimit } = require("./normalize-ai-runtime-config.cjs");
const { resolveAutomaticModelLimits } = require("./find-catalog-model-row.cjs");
const { skillsService } = require("./skills-service.cjs");
const { ensureBackgroundTasks } = require("./broadcast-background-tasks.cjs");
const { createThrottledProgressSender } = require("./create-throttled-progress-sender.cjs");
const { chatInjectInboxes } = require("./invoke-skill-scout.cjs");
const { mergeSessionMessages, attachToRunningSession, wrapInjectedContent } = require("./wrap-injected-content.cjs");


async function executeChatRequest(event, request, overrides = {}) {
  ensureBackgroundTasks();
  const config = await readProviderConfig();
  const modelId = overrides.modelId || request.modelId;
  let model = config.models.find((item) => item.id === modelId);
  if (!model) {
    throw new Error(
      config.models.length
        ? "Selected model not found"
        : "No models connected yet: add a provider and a model in Settings → Models"
    );
  }

  const providerId = overrides.providerId || model.providerId;
  const provider = config.providers.find((item) => item.id === providerId);
  if (!provider) {
    throw new Error("Provider for selected model not found");
  }

  const automaticLimits = await resolveAutomaticModelLimits(model, provider);
  const resolvedModelContext = normalizeContextLimit(automaticLimits.context, model.contextLimit);
  const hasFreshModelLimits =
    automaticLimits.context != null && automaticLimits.context !== model.contextLimit;
  const modelLimitsChanged =
    hasFreshModelLimits &&
    (model.contextLimit !== resolvedModelContext ||
      (automaticLimits.output != null && model.outputLimit !== automaticLimits.output));
  const modelContextTokens = clampTokenSetting(
    overrides.maxContextTokens,
    resolvedModelContext,
    { min: 8_000, max: ABSOLUTE_MAX_CONTEXT_TOKENS }
  );
  const modelCompactTokens = clampTokenSetting(
    overrides.autoCompactTokens,
    Math.floor(modelContextTokens * 0.8),
    { min: 4_000, max: Math.max(4_000, modelContextTokens - 1_000) }
  );
  model = {
    ...model,
    contextLimit: modelContextTokens,
    outputLimit: automaticLimits.output || model.outputLimit || undefined,
  };
  if (modelLimitsChanged) {
    const models = config.models.map((item) =>
      item.id === model.id ? { ...item, contextLimit: modelContextTokens, outputLimit: model.outputLimit } : item
    );
    await writeProviderConfig({ ...config, models });
  }

  if (!provider.apiKey) {
    throw new Error(`API key is empty for ${provider.name}`);
  }

  // Composer effort slider: only DeepSeek understands these controls, so an
  // effort chosen for another model is ignored instead of being translated
  // into a protocol parameter that provider never asked for.
  const requestedEffort = normalizeReasoningEffort(request.reasoningEffort);
  const reasoningEffort =
    requestedEffort && providerSupportsReasoningEffort(provider, model) ? requestedEffort : null;

  const studioCtx =
    request.studioContext && typeof request.studioContext === "object" && !Array.isArray(request.studioContext)
      ? request.studioContext
      : null;
  let rootPath = request.rootPath || null;
  let sessionRoot = request.sessionRoot || rootPath;
  if (studioCtx) {
    const studioStyleBook = require("../studio/styleBookService.cjs");
    const studioPaths = studioStyleBook.ensureStudioDirectories(app.getPath("userData"));
    if (studioCtx.mode === "stylebook") {
      rootPath = studioPaths.styleBooks;
      sessionRoot = studioPaths.sessionsStyleBook;
    } else if (studioCtx.mode === "video") {
      sessionRoot = studioPaths.sessionsVideo;
    }
  }

  const persistSession = overrides.persistSession !== false;
  let sessionId = request.sessionId || null;
  const incomingMessages = Array.isArray(request.messages) ? request.messages : [];
  // Usage metric: characters the user typed in their prompt. Count only the
  // latest real user turn (never assistant/tool output) and only genuine in-chat
  // sends — automated Runner and mini-agent ticks are not "typed by the user in the IDE".
  const isRunnerRun =
    typeof overrides.agentId === "string" && overrides.agentId.startsWith("runner:");
  const isMiniAgentRun =
    typeof overrides.agentId === "string" && overrides.agentId.startsWith("miniagent:");
  if (!isRunnerRun && !isMiniAgentRun) {
    try {
      const lastUser = [...incomingMessages].reverse().find(
        (m) => m && m.role === "user" && isRealUserMessage(m)
      );
      if (lastUser) {
        const text = (contentPartsToText(lastUser.content) || "").trim();
        usageStore.recordUserPrompt(text.length);
      }
    } catch {
      /* usage tracking must never break chat send */
    }
  }
  let requestMessages = incomingMessages;
  if (persistSession) {
    if (!sessionId) {
      const created = await memory.createSession(app, sessionRoot, {
        setActive: true,
      });
      sessionId = created.sessionId;
    }

    let storedSession = await memory.loadSession(app, sessionRoot, sessionId, {
      setActive: true,
    });
    // One-shot: second (or later) user send wipes prior transcript/compile completely.
    // Only the newest user turn may remain as context for this request.
    let oneShotWiped = false;
    if (storedSession?.oneShot === true) {
      const priorCount = Array.isArray(storedSession.messages) ? storedSession.messages.length : 0;
      if (priorCount > 0) {
        oneShotWiped = true;
        try {
          storedSession = await memory.clearSessionTranscript(app, sessionRoot, sessionId, {
            oneShot: true,
            title: storedSession.title,
          });
        } catch (clearErr) {
          console.warn("oneShot clearSessionTranscript failed:", clearErr?.message || clearErr);
          storedSession = {
            ...storedSession,
            messages: [],
            contextTokens: undefined,
            usage: undefined,
          };
        }
      }
    }
    const storedMessages = Array.isArray(storedSession?.messages) ? storedSession.messages : [];
    if (oneShotWiped) {
      // Never re-merge a stale UI transcript after wipe — keep only the latest user turn.
      let lastUser = null;
      for (let i = incomingMessages.length - 1; i >= 0; i -= 1) {
        const msg = incomingMessages[i];
        if (msg && msg.role === "user") {
          lastUser = msg;
          break;
        }
      }
      requestMessages = lastUser ? [lastUser] : [];
    } else {
      // Prefer on-disk agent transcript (with tool calls/results) over UI projection.
      requestMessages = mergeSessionMessages(storedMessages, incomingMessages);
    }
    await memory.saveSession(app, sessionRoot, sessionId, requestMessages, {});
  }

  const excludeToolNames = Array.isArray(request.excludeToolNames)
    ? request.excludeToolNames.map((name) => String(name || "").trim()).filter(Boolean)
    : [];
  // demo_design blocks until the human picks a variant in the chat viewer;
  // Runner and mini-agent runs have no viewer, so the tool is off there.
  if ((isRunnerRun || isMiniAgentRun) && !excludeToolNames.includes("demo_design")) {
    excludeToolNames.push("demo_design");
  }
  // The run slot and its abort signal are claimed before the prompt is composed so
  // the pre-turn skill scout below runs under the same Stop/cancellation contract
  // as the agent loop.
  const runSessionId = sessionId || `ephemeral-${Date.now().toString(16)}`;
  const abortController = new AbortController();
  const runKind = studioCtx ? "studio" : "coding";
  const slotCheck = chatSessions.tryRegister(runSessionId, abortController, runKind);
  if (!slotCheck.ok) {
    if (slotCheck.reason === "already_running") {
      const attached = attachToRunningSession(event, runSessionId, incomingMessages);
      if (attached) return attached;
      throw new Error("This chat session is already running. Wait for it to finish or press Stop.");
    }
    if (slotCheck.reason === "max_parallel") {
      throw new Error(
        `Too many chats running at once (${slotCheck.running}/${slotCheck.limit}). ` +
          `Wait for one to finish or press Stop — max ${chatSessions.MAX_PARALLEL_CHAT_SESSIONS} parallel chats.`
      );
    }
    throw new Error("Cannot start chat session.");
  }
  const injectInbox = [];
  chatInjectInboxes.set(runSessionId, injectInbox);

  // Per-chat «Компиляция» lever: compact exactly at this chat's threshold and keep
  // the turn going afterwards, round after round. The window is widened to fit
  // the threshold, but never past the model's real window when the provider
  // reports one.
  const compactLoop = (() => {
    if (request.compaction?.enabled !== true) return null;
    const wanted = Math.round(Number(request.compaction.tokens));
    const tokens = Math.min(
      Math.max(Number.isFinite(wanted) && wanted > 0 ? wanted : 312_000, 8_000),
      ABSOLUTE_MAX_CONTEXT_TOKENS - 1_000
    );
    const hardWindow = Number(automaticLimits.context) > 0 ? Number(automaticLimits.context) : ABSOLUTE_MAX_CONTEXT_TOKENS;
    const contextTokens = Math.min(Math.max(modelContextTokens, tokens + 1_000), hardWindow);
    return { contextTokens, compactTokens: Math.min(tokens, contextTokens - 1_000) };
  })();
  try {
    event.sender.send("agent:run-state", { sessionId: runSessionId, running: true, kind: runKind });
  } catch {
    // ignore
  }

  let result;
  let stoppedFlag = false;
  let mainProgress = null;
  try {
    if (!mainProgress) {
      mainProgress = createThrottledProgressSender(event, {
        sessionId: runSessionId,
        agentId: overrides.agentId,
        progressChannel: overrides.progressChannel,
        onProgress: (progress) => {
          if (typeof overrides.onProgress === "function") {
            try {
              overrides.onProgress(progress);
            } catch {
              /* */
            }
          }
        },
      });
    }
  let systemPrompt;
  // The main agent always runs in ComposeVC ("lopster") mode.
  const agentMode = "lopster";

  const lastUserMsg = [...requestMessages].reverse().find((m) => isRealUserMessage(m)) || null;
  // Multimodal: extract plain text only (images stay on the message for adapters).
  const lastUserText = lastUserMsg
    ? contentPartsToText(lastUserMsg.content) ||
      (typeof lastUserMsg.content === "string" ? lastUserMsg.content : "")
    : "";
  try {
    require("../system/appTelemetry.cjs").appTelemetry.recordChatRun();
  } catch {
    /* ignore */
  }
  const baseSystemPrompt = await buildSystemPromptWithCatalogs({
    rootPath,
    projectName: request.projectName,
    userDataPath: app.getPath("userData"),
    query: String(lastUserText || ""),
    // Chat-panel scoping: project instructions may be isolated per panel.
    panelId: typeof request.panelId === "string" ? request.panelId : "",
    excludeToolNames,
  });
  // Tool levers of this chat: cut the instructions of tools it switched off.
  let leveredSystemPrompt = toolLevers.stripDisabledToolInstructions(baseSystemPrompt, excludeToolNames);
  // Renderer-supplied context (per-workspace instructions).
  // It is appended before the base ComposeVC prompt, which stays authoritative.
  let studioPromptHeader = "";
  if (studioCtx) {
    const studioStyleBook = require("../studio/styleBookService.cjs");
    const studioProject = require("../studio/studioProjectService.cjs");
    const { countTokens } = require("../agent/tokenCount.cjs");
    const userDataPath = app.getPath("userData");
    const studioMode = studioCtx.mode === "stylebook" ? "stylebook" : "video";
    const defaultSys = studioStyleBook.getDefaultStudioSystemPrompt(studioMode);
    const customInstr = studioStyleBook.readModeInstructions(userDataPath, studioMode).trim();

    if (studioMode === "stylebook") {
      const existingBooks = studioStyleBook.listStyleBooks(userDataPath);
      const booksSummary = existingBooks.length
        ? existingBooks.map((b) => `- ${b.id} (${b.name}, ${b.fileCount} files, path: ${b.path})`).join("\n")
        : "(none yet)";
      studioPromptHeader = [
        `SYSTEM INSTRUCTIONS (STYLE BOOK STUDIO):\n${defaultSys}`,
        customInstr ? `USER MODE INSTRUCTIONS:\n${customInstr}` : "",
        `STYLE BOOKS ROOT DIRECTORY:\n${studioStyleBook.getStudioPaths(userDataPath).styleBooks}`,
        `EXISTING STYLE BOOKS (do NOT overwrite unless explicitly requested):\n${booksSummary}`,
      ]
        .filter(Boolean)
        .join("\n\n");
    } else {
      const vs = studioCtx.videoSettings || {};
      const bookId = studioCtx.styleBookId || studioStyleBook.DEFAULT_BOOK_ID;
      let loadedBook = null;
      if (bookId) {
        loadedBook = studioStyleBook.loadFullStyleBook(userDataPath, bookId);
      }

      const projId = studioCtx.projectId || "default-project";
      const timeline = studioProject.getTimeline(userDataPath, projId);
      const assets = rootPath ? studioProject.scanProjectAssets(rootPath) : [];
      const assetsList = assets.length
        ? assets.slice(0, 60).map((a) => `- [${a.category}] ${a.relativePath} (${a.path})`).join("\n")
        : "(no media assets found yet in working directory)";

      const audioTracksInfo = (timeline?.tracks || [])
        .filter((t) => t.type === "audio")
        .map((t) => `- Track "${t.name}" (muted=${Boolean(t.muted)}, vol=${t.volume ?? 1}, clips=${(t.clips || []).length})`)
        .join("\n");

      const devAnns = Array.isArray(studioCtx.devAnnotations) ? studioCtx.devAnnotations : [];
      const annsText = devAnns.length
        ? devAnns
            .map(
              (a, i) =>
                `${i + 1}. [${a.timeRangeLabel || a.timecodeLabel || `${a.timeSec?.toFixed?.(3) ?? 0}s`}] Frame #${a.frameNumber ?? "?"} | Shape=${a.tool || "rect"} | SourceCoords(px)=${JSON.stringify(a.sourceCoords)} | SourceRes=${a.sourceWidth}x${a.sourceHeight} | Video=${a.videoPath || studioCtx.activeVideoPath || "current"}\n   Feedback: ${a.comment || "(no comment)"}`
            )
            .join("\n")
        : "";

      const videoSettingsBlock = [
        "VIDEO SETTINGS:",
        `Aspect Ratio: ${vs.aspectRatio || "16:9"}`,
        `Resolution: ${vs.width || 1920}x${vs.height || 1080}`,
        `FPS: ${vs.fps || 30}`,
        `Renderer: ${String(vs.renderer || "cpu").toUpperCase()}${vs.gpuEncoder ? ` (${vs.gpuEncoder})` : ""}`,
        `Output Format: ${String(vs.container || "mp4").toUpperCase()} / ${String(vs.codec || "h264").toUpperCase()} (CRF ${vs.qualityCrf ?? 18}, Audio ${vs.audioFormat || "aac"} ${vs.audioBitrate || "320k"})`,
        `Working Directory: ${rootPath || "(not selected)"}`,
        `Style Book: ${loadedBook ? `${loadedBook.name} (${loadedBook.fileCount} docs, ${loadedBook.totalChars} chars, hash=${loadedBook.versionHash})` : "None"}`,
      ].join("\n");

      const projectContextBlock = [
        "PROJECT CONTEXT:",
        `Project Name: ${studioCtx.projectName || "Untitled Video Project"}`,
        `Active Video: ${studioCtx.activeVideoPath || "(none yet)"}`,
        `Audio Tracks:\n${audioTracksInfo || "(none)"}`,
        `Available Project Materials:\n${assetsList}`,
      ].join("\n\n");

      let bookSection = loadedBook ? `FULL STYLE BOOK CONTENT (100% COMPLETE, DO NOT IGNORE):\n${loadedBook.compiledText}` : "";
      const buildVideoHeader = () => [
        `SYSTEM INSTRUCTIONS (VIDEO STUDIO):\n${defaultSys}`,
        customInstr ? `USER MODE INSTRUCTIONS:\n${customInstr}` : "",
        videoSettingsBlock,
        projectContextBlock,
        annsText ? `VIDEO DEV MODE ANNOTATIONS (Address these exact frames/coordinates):\n${annsText}` : "",
        bookSection,
      ]
        .filter(Boolean)
        .join("\n\n");
      studioPromptHeader = buildVideoHeader();

      // Strict context window compatibility check — NEVER silently truncate the style book
      const msgTextTokens = requestMessages.reduce((acc, m) => acc + countTokens(contentPartsToText(m.content) || ""), 0);
      const studioTokens = countTokens(studioPromptHeader);
      const baseOverhead = countTokens(leveredSystemPrompt) + 2000;
      const totalRequired = studioTokens + msgTextTokens + baseOverhead;
      const reserveOutput = Math.min(8192, Math.floor(modelContextTokens * 0.12));
      if (loadedBook && (totalRequired + reserveOutput > modelContextTokens || loadedBook.totalTokens > modelContextTokens * 0.45)) {
        // Too big for this model (or would crowd out the work): load the compact book —
        // core chapters in full + absolute paths of the rest for on-demand reading.
        bookSection = studioStyleBook.compactStyleBook(loadedBook, Math.max(4000, Math.floor(modelContextTokens * 0.2)));
        studioPromptHeader = buildVideoHeader();
      }
      const totalRequired2 = countTokens(studioPromptHeader) + msgTextTokens + baseOverhead;
      if (totalRequired2 + reserveOutput > modelContextTokens) {
        const bookTokens = loadedBook ? loadedBook.totalTokens : 0;
        const bookDocs = loadedBook ? loadedBook.fileCount : 0;
        throw new Error(
          `Полная книга стиля "${loadedBook?.name || bookId}" (${bookDocs} документов, ~${bookTokens.toLocaleString()} токенов) и контекст проекта (~${totalRequired.toLocaleString()} токенов с ответом) не помещаются в контекстное окно модели "${model.name}" (${modelContextTokens.toLocaleString()} токенов). ` +
            `ComposeVC никогда не обрезает книгу стиля молча. Пожалуйста, выберите модель с контекстным окном не менее ${Math.ceil((totalRequired + reserveOutput) / 1000)}K токенов.`
        );
      }
    }
  }

  const clientSystemAppend =
    typeof request.systemPromptAppend === "string" ? request.systemPromptAppend.trim() : "";
  const activeSystemPrompts = [
    overrides.systemPrompt,
    studioPromptHeader,
    clientSystemAppend,
  ].filter((prompt) => typeof prompt === "string" && prompt.trim());
  systemPrompt =
    overrides.systemPromptOnly === true
      ? clientSystemAppend
      : activeSystemPrompts.length > 0
        ? `${activeSystemPrompts.join("\n\n")}\n\n--- Injected ComposeVC context ---\n${leveredSystemPrompt}`
        : leveredSystemPrompt;
  if (request.thinkingMax === true) {
    systemPrompt += `\n\n${THINKING_MAX_PROMPT}`;
  }

  const skillScoutSignal = abortController.signal;
  let skillScoutSection = "";
  let memoryDigSection = "";
  // Per-chat skills lever: `{ enabled }` only, sent by the lever itself. Runs
  // without an explicit flag (Runner / mini-agent / side chats) do NOT pay for a
  // background scout.
  const skillScoutRequest =
    request.skillScout && typeof request.skillScout === "object" && !Array.isArray(request.skillScout)
      ? request.skillScout
      : null;
  const skillScoutEnabled = skillScoutRequest ? skillScoutRequest.enabled === true : false;
  const emitSkillScout = (payload) => {
    try {
      mainProgress?.({ type: "skill_scout", sessionId: runSessionId, scout: payload });
    } catch {
      /* progress must never break the turn */
    }
  };

  try {
    // ── Global memory dig ───────────────────────────────────────────────────
    // Per-chat memory lever: a separate model digs through the shared global
    // memory and every chat transcript for the configured minutes (the clock is
    // the only limit) with this chat's full context, then the briefing is put in
    // front of the main agent. The same runner backs memory_search action=dig
    // mid-turn. Failures degrade to "no briefing", never block the task.
    const memoryUserData = app.getPath("userData");
    const runMemoryDigFor = async ({ messages, task, minutes, signal }) => {
      const memorySettings = globalMemory.store.readSettings(memoryUserData);
      const picked = globalMemory.store.resolveMemoryModel(config, memorySettings, model, provider);
      return globalMemory.runMemoryDig({
        userDataPath: memoryUserData,
        provider: picked.provider,
        model: picked.model,
        messages,
        task,
        // Explicit override (memory_search minutes=…) → else this chat's own timer.
        minutes: Number(minutes) > 0 ? globalMemory.store.clampDigMinutes(minutes) : chatDigMinutes,
        signal,
        onEvent: (payload) => {
          try {
            mainProgress?.({ type: "memory_dig", sessionId: runSessionId, dig: payload });
          } catch {
            /* progress must never break the turn */
          }
        },
      });
    };
    // Dig timer is per chat (chat levers modal), default 1 minute.
    const chatDigMinutes = globalMemory.store.clampDigMinutes(request.memoryDig?.minutes);
    const memoryDigEnabled =
      request.memoryDig && typeof request.memoryDig === "object" && request.memoryDig.enabled === true;
    const STOPPED = Symbol("stopped");

    // ── Background skill scout ──────────────────────────────────────────────
    // When the lever is on, the scout reads the FULL installed library in
    // chunks against the user's task. Any failure degrades (never blocks).
    const runScoutStage = async () => {
      if (!skillScoutEnabled || skillScoutSignal.aborted) return "";
      try {
        const userDataPath = app.getPath("userData");
        const scoutSettings = skillScout.readScoutSettings(userDataPath);
        const scoutModel = skillScout.resolveScoutModel(config, scoutSettings, model, provider);
        const library = await skillsService.listLibrary();
        const report = await skillScout.runSkillScout({
          library: Array.isArray(library?.skills) ? library.skills : [],
          task: lastUserText,
          provider: scoutModel.provider,
          model: scoutModel.model,
          settings: scoutSettings,
          signal: skillScoutSignal,
          onEvent: emitSkillScout,
        });
        if (skillScoutSignal.aborted) {
          emitSkillScout({ phase: "error", error: "Остановлено" });
          return STOPPED;
        }
        if (report && Array.isArray(report.skills) && report.skills.length) {
          return agentPrompts.buildSkillScoutSection({
            skills: report.skills,
            note: report.note || skillScout.describeReport(report),
          });
        }
      } catch (scoutError) {
        if (skillScoutSignal.aborted) {
          emitSkillScout({ phase: "error", error: "Остановлено" });
          return STOPPED;
        }
        console.warn("skill scout failed:", scoutError?.message || scoutError);
        emitSkillScout({
          phase: "error",
          error: skillScout.failureText(scoutError) || "Скаут скиллов недоступен",
        });
      }
      return "";
    };

    // ── Global memory dig (per-chat lever) ──────────────────────────────────
    const runMemoryStage = async () => {
      if (!memoryDigEnabled || skillScoutSignal.aborted) return "";
      try {
        const minutes = chatDigMinutes;
        const report = await runMemoryDigFor({
          messages: requestMessages,
          task: lastUserText,
          minutes,
          signal: skillScoutSignal,
        });
        return globalMemory.buildDigSection(report, minutes) || "";
      } catch (digError) {
        if (skillScoutSignal.aborted) return STOPPED;
        console.warn("memory dig failed:", digError?.message || digError);
        try {
          mainProgress?.({
            type: "memory_dig",
            sessionId: runSessionId,
            dig: { phase: "error", error: String(digError?.message || digError).slice(0, 200) },
          });
        } catch {
          /* */
        }
        return "";
      }
    };

    // Both levers prepare the agent independently: run them side by side, then
    // add their sections in a fixed order (skills first, then memory).
    const [scoutResult, memoryResult] = await Promise.all([runScoutStage(), runMemoryStage()]);
    if (scoutResult === STOPPED || memoryResult === STOPPED || skillScoutSignal.aborted) {
      stoppedFlag = true;
      return { text: "Остановлено.", provider, model, sessionId: runSessionId, stopped: true };
    }
    skillScoutSection = scoutResult;
    memoryDigSection = memoryResult;
    if (skillScoutSection) systemPrompt += `\n\n${skillScoutSection}`;
    if (memoryDigSection) systemPrompt += `\n\n${memoryDigSection}`;

    try {
      result = await runAgentLoop({
        provider,
        model,
        messages: requestMessages,
        systemPrompt,
        sessionId: runSessionId,
        thinkingMax: request.thinkingMax === true,
        reasoningEffort: reasoningEffort,
        toolContext: {
          rootPath,
          projectName: request.projectName || null,
          userDataPath: app.getPath("userData"),
          // memory_search action=dig — timed dig with the live transcript of this run.
          memoryDig: ({ focus, minutes, signal, messages }) =>
            runMemoryDigFor({
              messages: Array.isArray(messages) && messages.length ? messages : requestMessages,
              task: [lastUserText, focus ? `Focus of this dig: ${focus}` : ""].filter(Boolean).join("\n\n"),
              minutes,
              signal: signal || abortController.signal,
            }),
          invalidateContext: () => invalidateContextCache(rootPath),
          onMcpChanged: (payload) => {
            try { event.sender.send("mcp:changed", payload || { type: "changed" }); } catch {}
          },
          // Tasks tab: the `tasks` tool writes the same file the UI reads.
          onTasksChanged: (payload) => broadcastTasksChanged(payload),
        },
        signal: abortController.signal,
        tokenCountingMode: config.tokenCountingMode || "provider",
         maxContextTokens: compactLoop ? compactLoop.contextTokens : modelContextTokens,
         autoCompactTokens: compactLoop ? compactLoop.compactTokens : modelCompactTokens,
        compactLoop: Boolean(compactLoop),
        rootPath,
        userDataPath: app.getPath("userData"),
        excludeToolNames,
        onMessagesChange: async (messages) => {
          if (!persistSession) return;
          const messagesToSave = messages;
          await memory.saveSession(app, sessionRoot, sessionId, messagesToSave, {
            usage: result?.usage,
            contextTokens: result?.contextTokens,
            throttle: true,
          });
        },
        // Messages the user pushed into this running turn from the queue.
        takeInjectedMessages: () =>
          injectInbox.splice(0).map((item) => {
            mainProgress?.({ type: "user_injected", sessionId: runSessionId, injectId: item.id, text: item.text, injectedImages: item.images });
            const message = { role: "user", content: wrapInjectedContent(item.content) };
            if (item.images?.length) message.images = item.images;
            return message;
          }),
        onProgress: mainProgress,
      });
    } catch (error) {
      // All retries were exhausted (or a non-retryable error occurred). Safety net:
      // never leave the conversation in a broken/lost state — record what happened
      // as the assistant's turn so the user and future turns retain full context.
      const rawFailure = error?.message || error;
      const failureText = isCyberFlagErrorText(rawFailure)
        ? String(rawFailure)
        : `Request failed after multiple retries: ${rawFailure}`;
      const recoveredMessages = Array.isArray(error?.recoveredMessages) ? error.recoveredMessages : requestMessages;
      const fullHistory = [...recoveredMessages, { role: "assistant", content: failureText }];
      let saved = null;
      if (persistSession) {
        saved = await memory.saveSession(app, sessionRoot, sessionId, fullHistory, {
          usage: error?.usage || result?.usage,
          contextTokens: error?.contextTokens || result?.contextTokens,
          force: true,
        });
      }
      stoppedFlag = Boolean(error?.stopped);
      return {
        text: failureText,
        provider,
        model,
        sessionId: saved?.sessionId || runSessionId,
        sessionTitle: saved?.title,
        usage: error?.usage || result?.usage,
        contextTokens: error?.contextTokens || result?.contextTokens,
        stopped: stoppedFlag,
      };
    }
    } catch (skillScoutError) {
      if (!skillScoutSignal.aborted) throw skillScoutError;
      throw Object.assign(new Error("Stopped."), { stopped: true, usage: result?.usage });
    } finally {
      if (skillScoutSection) systemPrompt = systemPrompt.replace(skillScoutSection, "").trimEnd();
      if (memoryDigSection) systemPrompt = systemPrompt.replace(memoryDigSection, "").trimEnd();
    }

    // Prefer agent transcript. Ensure the latest real user request is never missing
    // (compact / tool-heavy turns can push it out of the keep-recent window).
    let fullHistory = Array.isArray(result.messages)
      ? result.messages
      : [...requestMessages, { role: "assistant", content: result.text }];
    {
      const lastUserWanted =
        typeof lastUserText === "string" && lastUserText.trim() ? lastUserText : null;
      if (lastUserWanted && Array.isArray(fullHistory)) {
        const wantedText = String(lastUserWanted).trim();
        // Multimodal content is string | ChatContentPart[] — never String(array) compare
        // (that becomes "[object Object],…" and falsely re-injects a second user bubble).
        const userTextOf = (m) => contentPartsToText(m?.content).trim();
        const hasUser = fullHistory.some(
          (m) => m?.role === "user" && userTextOf(m) === wantedText
        );
        // Image-only turns: lastUserText may be empty while lastUserMsg still exists.
        const hasImageOnlyUser =
          !wantedText &&
          lastUserMsg &&
          fullHistory.some(
            (m) =>
              m?.role === "user" &&
              ((Array.isArray(m.images) && m.images.length > 0) ||
                (Array.isArray(m.content) &&
                  m.content.some(
                    (p) =>
                      p &&
                      typeof p === "object" &&
                      (p.type === "image_url" || p.type === "image")
                  )))
          );
        if (!hasUser && !hasImageOnlyUser) {
          const inject = lastUserMsg
                ? {
                    role: "user",
                    content: lastUserMsg.content,
                    ...(Array.isArray(lastUserMsg.images) && lastUserMsg.images.length
                      ? { images: lastUserMsg.images }
                      : {}),
                  }
                : { role: "user", content: String(lastUserWanted) };
          // Insert before the first assistant/tool block of the last turn if possible,
          // otherwise append before trailing assistant text.
          let insertAt = fullHistory.length;
          for (let i = fullHistory.length - 1; i >= 0; i--) {
            if (fullHistory[i]?.role === "user") {
              insertAt = i + 1;
              break;
            }
            if (fullHistory[i]?.role === "assistant" || fullHistory[i]?.role === "tool") {
              insertAt = i;
            }
          }
          // If no user at all, put inject at the start of the trailing assistant/tool run.
          const anyUser = fullHistory.some((m) => m?.role === "user");
          if (!anyUser) {
            let i = fullHistory.length - 1;
            while (i >= 0 && (fullHistory[i]?.role === "assistant" || fullHistory[i]?.role === "tool")) i--;
            insertAt = i + 1;
          }
          fullHistory = [
            ...fullHistory.slice(0, insertAt),
            inject,
            ...fullHistory.slice(insertAt),
          ];
        }
      }
    }
    // End-of-answer summary, stored on the final assistant message so it is
    // still there after a restart / history reload.
    const turnStats = result.stats
      ? {
          totalMs: result.stats.totalMs,
          firstTokenMs: result.stats.firstTokenMs,
          generationMs: result.stats.generationMs,
          modelMs: result.stats.modelMs,
          modelCalls: result.stats.modelCalls,
          toolMs: result.stats.toolMs,
          toolCalls: result.stats.toolCalls,
          promptTokens: result.usage?.promptTokens,
          completionTokens: result.usage?.completionTokens,
          estimated: result.usage?.estimated === true,
          contextTokens: result.contextTokens || undefined,
          contextLimit: model.contextLimit || undefined,
          modelName: model.name || undefined,
          finishedAt: Date.now(),
        }
      : null;
    if (turnStats && !result.stopped) {
      for (let i = fullHistory.length - 1; i >= 0; i--) {
        const message = fullHistory[i];
        if (message?.role === "user") break;
        if (message?.role === "assistant" && !message.toolCalls?.length) {
          fullHistory = [...fullHistory.slice(0, i), { ...message, runStats: turnStats }, ...fullHistory.slice(i + 1)];
          break;
        }
      }
    }

    let saved = null;
    if (persistSession) {
      saved = await memory.saveSession(app, sessionRoot, sessionId, fullHistory, {
        usage: result.usage,
        contextTokens: result.contextTokens,
        force: true,
      });
    }

    // Global memory: automatic journal entry for this turn (fire-and-forget).
    if (persistSession) {
      const newMessages = Array.isArray(result.messages)
        ? result.messages.slice(Math.min(requestMessages.length, result.messages.length))
        : [];
      globalMemory
        .journalTurn(app.getPath("userData"), {
          userText: lastUserText,
          newMessages,
          finalText: result.text,
          stopped: Boolean(result.stopped),
          rootPath,
          projectName: request.projectName || null,
          sessionId: saved?.sessionId || sessionId,
          chatTitle: saved?.title || null,
        })
        .catch((journalError) => console.warn("memory journal failed:", journalError?.message || journalError));
    }

    // File restore is handled by per-project .backup (edit_file/create_file + restore_backup tool).
    // No full-tree timeline snapshots after each turn.

    stoppedFlag = Boolean(result.stopped);
    return {
      text: result.text,
      /** DeepSeek chain of thought for the final answer (viewable think block). */
      reasoning:
        typeof result.reasoning === "string" && result.reasoning.trim()
          ? result.reasoning
          : undefined,
      provider,
      model,
      sessionId: saved?.sessionId,
      sessionTitle: saved?.title,
      usage: result.usage,
      /** Turn timing for the chat's end-of-answer summary. */
      stats: result.stats || undefined,
      /** Ready-made summary (same object that was saved on the final message). */
      runStats: turnStats || undefined,
      contextTokens: result.contextTokens,
      contextLimit: model.contextLimit,
      outputLimit: model.outputLimit,
      images:
        Array.isArray(result.images) && result.images.length ? result.images : undefined,
      stopped: result.stopped,
      agentMode,
      compactedMessages: result.compactionResult ? result.compactionResult.compactedMessages : undefined,
      compactionInfo: result.compactionResult
        ? {
            tokensBefore: result.compactionResult.tokensBefore,
            tokensAfter: result.compactionResult.tokensAfter,
            removedCount: result.compactionResult.removedCount,
          }
        : undefined,
    };
  } finally {
    try {
      if (typeof mainProgress?.flush === "function") mainProgress.flush();
      if (typeof mainProgress?.close === "function") mainProgress.close();
    } catch {
      /* */
    }
    chatSessions.unregister(runSessionId, abortController);
    // Anything still in the inbox was never seen by the model; the renderer keeps
    // those items queued and sends them as the next turn.
    if (chatInjectInboxes.get(runSessionId) === injectInbox) chatInjectInboxes.delete(runSessionId);
    try {
      event.sender.send("agent:run-state", {
        sessionId: runSessionId,
        running: false,
        kind: runKind,
        stopped: stoppedFlag || Boolean(result?.stopped),
      });
    } catch {
      // ignore
    }
  }
}
module.exports = { executeChatRequest };
