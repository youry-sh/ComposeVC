const { getToolSchemas, getToolSchemasAsync, countToolSchemaTokens, getAdapter, supportsReasoningEffort, countTokens, countMessagesTokens, codeImpactHost, getTool, chatSessions, rejectAllPending, trackExternalUsage, compactMessages, createAskUserHandler, workTimerStore, createSpawnSubagentHandler, makeUsageEstimate, getCycleDirective, isExcludedCall, dispatch } = require("./00-requires.cjs");
const { MAX_TOTAL_ITERATIONS, toolsByNameLength, clampTokenBudget, DEFAULT_MAX_CONTEXT_TOKENS, ABSOLUTE_MAX_CONTEXT_TOKENS, DEFAULT_AUTO_COMPACT_TOKENS, getWorkTimerStatus, MAX_SUBAGENT_TOTAL_ITERATIONS, THINKING_MAX_REQUIRED_CYCLES, STREAM_DELTA_FORCE_CHARS, STREAM_DELTA_FLUSH_MS, isContextOverflowError, buildWorkTimerNudge, MAX_CODE_IMPACT_NUDGES, hardNormalizeToolName, MAX_TOOL_CALLS_PER_RESPONSE, WRAP_UP_NUDGE } = require("./context-overflow-re.cjs");
const { createDeferredTools, loadToolsOutcome, LOAD_TOOLS } = require("./deferredTools.cjs");
const p02 = require("./normalize-message-tool-calls.cjs");
const p03 = require("./to-display-content.cjs");


async function runAgentLoopInner({
  provider,
  model,
  messages,
  systemPrompt,
  toolContext,
  onProgress,
  onMessagesChange,
  signal,
  tokenCountingMode = "provider",
  maxContextTokens,
  autoCompactTokens,
  keepRecentMessages,
  maxIterations = MAX_TOTAL_ITERATIONS,
  excludeToolNames = [],
  disableTools = false,
  builtinToolsOnly = false,
  isSubagent = false,
  subagentDepth = 0,
  sessionId = null,
  rootPath = null,
  userDataPath = null,
  thinkingMax = false,
  reasoningEffort = null,
  /** Timing accumulator owned by runAgentLoop (always present there). */
  runStats = { startedAt: Date.now(), firstTokenMs: null, modelMs: 0, generationMs: 0, modelCalls: 0, toolMs: 0, toolCalls: 0 },
  /** Per-chat compaction lever: compact at the threshold, then keep working — no step cap. */
  compactLoop = false,
  /** () => user messages pushed into this turn mid-run (renderer queue → "в ход"). */
  takeInjectedMessages = null,
}) {
  const toolsUserDataPath = userDataPath || toolContext?.userDataPath || null;
  const toolsRootPath = rootPath || toolContext?.rootPath || null;
  let tools = disableTools
    ? []
    : builtinToolsOnly
      ? getToolSchemas({ excludeNames: excludeToolNames, toolContext: { userDataPath: toolsUserDataPath } })
      : await getToolSchemasAsync({
          excludeNames: excludeToolNames,
          userDataPath: toolsUserDataPath,
          rootPath: toolsRootPath,
        });
  let toolsSorted = toolsByNameLength(tools);
  const excludedToolSet = new Set((excludeToolNames || []).map((name) => String(name || "").trim()).filter(Boolean));
  let toolsFingerprint = tools
    .map((t) => `${t.name}:${(t.description || "").slice(0, 48)}`)
    .join("|");
  const refreshToolSchemas = async (force = false) => {
    if (disableTools || builtinToolsOnly) return false;
    if (!toolsUserDataPath && !force) return false;
    try {
      const next = await getToolSchemasAsync({
        excludeNames: excludeToolNames,
        userDataPath: toolsUserDataPath,
        rootPath: toolsRootPath,
      });
      const nextFingerprint = next
        .map((t) => `${t.name}:${(t.description || "").slice(0, 48)}`)
        .join("|");
      if (!force && nextFingerprint === toolsFingerprint) return false;
      tools = next;
      toolsFingerprint = nextFingerprint;
      syncSentTools();
      return true;
    } catch {
      return false;
    }
  };
  const adapter = getAdapter(provider.type);
  // DeepSeek streams a real chain of thought (reasoning_content). Surface it in
  // the chat exactly like the explicit think tool: immediately, and viewable
  // afterwards. Every other provider keeps the old silent behaviour unless
  // Thinking-max is on.
  const surfaceNativeReasoning =
    thinkingMax === true || supportsReasoningEffort(provider, model);
  // AI Runtime maxContextTokens is the hard window. Per-model contextLimit is informational only
  // (many configs still ship models with the old 256k default and must not override the setting).
  const contextLimit = clampTokenBudget(maxContextTokens, DEFAULT_MAX_CONTEXT_TOKENS, {
    min: 8_000,
    max: ABSOLUTE_MAX_CONTEXT_TOKENS,
  });
  const compactThreshold = (() => {
    const compactCap = Math.max(4_000, contextLimit - 1_000);
    let threshold = clampTokenBudget(autoCompactTokens, Math.min(DEFAULT_AUTO_COMPACT_TOKENS, compactCap), {
      min: 4_000,
      max: compactCap,
    });
    if (threshold >= contextLimit) threshold = Math.max(4_000, contextLimit - 1_000);
    return threshold;
  })();
  const keepRecent =
    Number.isFinite(Number(keepRecentMessages)) && Number(keepRecentMessages) > 0
      ? Math.floor(Number(keepRecentMessages))
      : 16;
  let compactionResult = null;
  let workingMessages = p02.normalizeMessageToolCalls(messages, tools);

  const systemPromptTokens = countTokens(systemPrompt || "");
  // Rare builtins stay out of the request until loaded (see deferredTools.cjs):
  // `tools` is everything callable, `sentTools` is what the model is shown.
  const deferredTools = createDeferredTools({ thinkingMax, history: messages });
  let sentTools = tools;
  let sentToolsDirty = false;
  let toolSchemaTokens = 0;
  const syncSentTools = () => {
    deferredTools.setAll(tools);
    sentTools = deferredTools.visible();
    const names = new Set(tools.map((t) => t.name));
    toolsSorted = toolsByNameLength([...tools, ...sentTools.filter((t) => !names.has(t.name))]);
    toolSchemaTokens = countToolSchemaTokens(sentTools);
  };
  syncSentTools();

  const usageTotals = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let lastPromptTokens = 0;
  let lastText = "";
  /** Reasoning of the most recent model call — returned so the UI can show it. */
  let lastReasoning = "";
  let cachedContextMessages = null;
  let cachedContextTokens = 0;
  const currentContextTokens = () => {
    if (cachedContextMessages !== workingMessages) {
      cachedContextMessages = workingMessages;
      cachedContextTokens = countMessagesTokens(workingMessages) + systemPromptTokens + toolSchemaTokens;
    }
    return Math.max(lastPromptTokens || 0, cachedContextTokens || 0);
  };
  let thinkingMaxCycles = 0;
  // Set after a forced compaction on a provider overflow; a second overflow right
  // after it fails the turn instead of compacting in a loop.
  let overflowCompacted = false;
  // Kept only in this run's tool context. work_timer owns the deadline and offers no cancel/extend action.
  const workTimer = { startedAt: null, deadlineAt: null, totalMinutes: null };
  /** Code-impact open-blocker nudges this turn (also capped inside host). */
  let codeImpactNudgeCount = 0;

  // Per-turn relation session: after edit/create → impact card; blockers → beforeFinal nudge.
  // Root agent only — shared engine session must not be clobbered by parallel subagents.
  const codeImpact =
    !isSubagent && toolContext?.rootPath
      ? codeImpactHost.createTurnSession(toolContext.rootPath)
      : null;
  // Warm index in background — must not block first model call.
  if (codeImpact) {
    Promise.resolve()
      .then(() => codeImpact.ensureIndexed())
      .catch(() => {
        /* best-effort */
      });
  }

  // Stop is cooperative, not a mid-request network abort: the HTTP adapters buffer the
  // whole response body before returning (no real token streaming), so aborting a request
  // in flight would just throw away that response with nothing recovered. Instead we check
  // the signal between loop steps and return everything gathered so far — the user's
  // "stop" always yields whatever was actually generated, never an empty/lost turn.
  const withAssistantMessage = (text, images, reasoningContent) => {
    const msg = { role: "assistant", content: text || "" };
    if (reasoningContent) msg.reasoning_content = reasoningContent;
    if (Array.isArray(images) && images.length) msg.images = images;
    return [...workingMessages, msg];
  };

  /**
   * Assistant turns that committed toolCalls without a matching role:"tool" leave the
   * transcript invalid for providers/UI. Walk the working list and return still-open calls.
   */
  const findOpenToolCalls = () => {
    const open = new Map();
    for (const msg of workingMessages) {
      if (!msg || typeof msg !== "object") continue;
      if (msg.role === "assistant" && Array.isArray(msg.toolCalls)) {
        for (const call of msg.toolCalls) {
          if (!call || typeof call !== "object") continue;
          const id = call.id != null ? String(call.id) : "";
          if (!id) continue;
          open.set(id, {
            id,
            name: call.name ? String(call.name) : "tool",
          });
        }
      } else if (msg.role === "tool" && msg.toolCallId != null) {
        open.delete(String(msg.toolCallId));
      }
    }
    return [...open.values()];
  };

  /**
   * Append synthetic role:"tool" rows for every open toolCallId (same shape as real results).
   * Idempotent: already-closed ids are skipped. Emits tool_end so live UI cards settle.
   */
  const closeOpenToolCalls = (reason = "Stopped by user") => {
    const open = findOpenToolCalls();
    if (!open.length) return 0;
    const content = `Error: ${reason}`;
    for (const call of open) {
      workingMessages = [
        ...workingMessages,
        {
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content,
        },
      ];
      onProgress?.({
        type: "tool_end",
        toolCallId: call.id,
        name: call.name,
        ok: false,
        result: reason,
      });
    }
    return open.length;
  };

  /**
   * After successful edit_file/create_file/restore_backup: impact card under tool result.
   * Best-effort — never throws into the loop.
   */
  const attachImpactCardToOutcome = (outcome, hit) => {
    if (!hit?.card || !outcome) return outcome;
    onProgress?.({
      type: "code_impact",
      paths: codeImpact?.state?.lastWritePaths || [],
      openBlockers: hit.openBlockers || 0,
      open: (hit.open || []).length,
    });
    if (outcome.data && typeof outcome.data === "object") {
      const baseText =
        typeof outcome.data.__toolText === "string" ? outcome.data.__toolText : null;
      const data = {
        ...outcome.data,
        codeImpact: {
          openBlockers: hit.openBlockers || 0,
          open: (hit.open || []).map((o) => ({
            path: o.path,
            severity: o.severity,
            reason: o.reason,
            id: o.id,
          })),
        },
      };
      if (baseText) {
        data.__toolText = codeImpactHost.appendCardToToolText(baseText, hit.card);
      } else {
        data.__impactCard = hit.card;
      }
      return { ...outcome, data };
    }
    if (typeof outcome.data === "string") {
      return {
        ...outcome,
        data: codeImpactHost.appendCardToToolText(outcome.data, hit.card),
      };
    }
    return outcome;
  };

  const enrichWriteOutcomeWithImpact = async (call, outcome) => {
    if (!codeImpact || !outcome?.ok || !call?.name) return outcome;
    if (!codeImpactHost.WRITE_TOOLS.has(call.name)) return outcome;
    try {
      const hit = await codeImpact.noteWriteTool(call.name, outcome.data);
      if (!hit?.card) return outcome;
      return attachImpactCardToOutcome(outcome, hit);
    } catch {
      return outcome;
    }
  };

  /**
   * Coalesce all successful writes in a tool batch → one reindex + one open-set merge.
   * Falls back to per-tool enrich when only one write.
   */
  const enrichBatchWritesWithImpact = async (outcomesList) => {
    if (!codeImpact || !Array.isArray(outcomesList)) return outcomesList;
    const writeEntries = [];
    for (let i = 0; i < outcomesList.length; i += 1) {
      const entry = outcomesList[i];
      if (!entry?.call || !entry?.outcome?.ok) continue;
      if (!codeImpactHost.WRITE_TOOLS.has(entry.call.name)) continue;
      writeEntries.push({ index: i, entry });
    }
    if (!writeEntries.length) return outcomesList;
    if (writeEntries.length === 1) {
      const { index, entry } = writeEntries[0];
      const enriched = await enrichWriteOutcomeWithImpact(entry.call, entry.outcome);
      outcomesList[index] = { call: entry.call, outcome: enriched };
      return outcomesList;
    }
    try {
      const paths = [];
      for (const { entry } of writeEntries) {
        const d = entry.outcome.data;
        if (d && typeof d === "object") {
          if (typeof d.path === "string" && d.path) paths.push(d.path);
          if (Array.isArray(d.paths)) {
            for (const p of d.paths) if (typeof p === "string" && p) paths.push(p);
          }
          if (typeof d.restoredPath === "string" && d.restoredPath) {
            paths.push(d.restoredPath);
          }
        }
      }
      if (!paths.length) return outcomesList;
      const hit = await codeImpact.noteWritePaths(paths);
      if (!hit?.card) return outcomesList;
      // Attach same coalesced card to the last write outcome (avoid N×2k cards)
      const last = writeEntries[writeEntries.length - 1];
      outcomesList[last.index] = {
        call: last.entry.call,
        outcome: attachImpactCardToOutcome(last.entry.outcome, hit),
      };
      return outcomesList;
    } catch {
      // fallback per-tool
      for (const { index, entry } of writeEntries) {
        try {
          const enriched = await enrichWriteOutcomeWithImpact(entry.call, entry.outcome);
          outcomesList[index] = { call: entry.call, outcome: enriched };
        } catch {
          /* keep */
        }
      }
      return outcomesList;
    }
  };

  /** Successful read_file of an open obligation path → auto mark seen / close should+info */
  const noteReadFileForImpact = (call, outcome) => {
    if (!codeImpact || !outcome?.ok || call?.name !== "read_file") return;
    try {
      const p =
        (outcome.data && typeof outcome.data === "object" && outcome.data.path) ||
        call?.input?.path ||
        null;
      if (!p || typeof p !== "string") return;
      if (typeof codeImpact.markSeenOnRead === "function") {
        codeImpact.markSeenOnRead(p, { closeBlockers: false });
      } else {
        codeImpact.markReviewed([p]);
      }
    } catch {
      /* best-effort */
    }
  };

  /** Write completed tool outcomes into workingMessages (shared by success + mid-batch abort). */
  const appendToolOutcomes = async (outcomesList) => {
    if (!Array.isArray(outcomesList)) return;
    for (const entry of outcomesList) {
      if (!entry) continue;
      const { call, outcome } = entry;
      if (!call?.id) continue;
      // Skip if this id was already closed (defensive re-entry).
      if (workingMessages.some((m) => m?.role === "tool" && String(m.toolCallId) === String(call.id))) {
        continue;
      }
      const toolDef = getTool(call.name);
      if (outcome?.ok && toolDef && toolDef.isReadOnly === false) {
        // toolContext is the call-site bag; fullToolContext may not exist yet at define-time.
        toolContext?.invalidateContext?.();
      }
      let displayData = outcome?.data;
      // Prefer preformatted impact-enriched text when present on write tools.
      if (
        outcome?.ok &&
        displayData &&
        typeof displayData === "object" &&
        typeof displayData.__impactCard === "string" &&
        !displayData.__toolText
      ) {
        try {
          const core = JSON.stringify({
            path: displayData.path,
            replacements: displayData.replacements,
            matchStrategy: displayData.matchStrategy,
            created: displayData.created,
            bytesWritten: displayData.bytesWritten,
            backup: displayData.backup,
          });
          displayData = {
            ...displayData,
            __toolText: codeImpactHost.appendCardToToolText(core, displayData.__impactCard),
          };
        } catch {
          /* keep raw */
        }
      }
      const toolImages =
        outcome?.ok && displayData && typeof displayData === "object"
          ? p02.extractToolImages(displayData)
          : undefined;
      const toolMsg = {
        role: "tool",
        toolCallId: call.id,
        toolName: call.name,
        content: outcome?.ok
          ? await p02.toDisplayContentAsync(displayData, call.name)
          : `Error: ${outcome?.error || "failed"}`,
      };
      if (toolImages?.length) {
        toolMsg.images = toolImages;
        // Provenance marker: adapters may forward only explicitly declared tool
        // attachments, never image-looking metadata recovered from older history.
        toolMsg.toolImagesExplicit = true;
      }
      workingMessages = [...workingMessages, toolMsg];
      if (toolImages?.length) {
        onProgress?.({
          type: "tool_images",
          toolCallId: call.id,
          name: call.name,
          images: toolImages,
        });
      }
    }
  };

  /** Dispose registered tool side effects when this root run is stopped. */
  const hardKillRuntime = () => {
    if (isSubagent) return null;
    try {
      return require("../../tools/registry.cjs").disposeAllToolRuntime();
    } catch {
      return null;
    }
  };

  const stoppedResult = async () => {
    // MultiIDE: dispose shared tool side effects and pending prompts only when no
    // other chat sessions are still running. This session's tools already listen to
    // AbortSignal (bash kills its own children on abort).
    const soleSession = !isSubagent && !chatSessions.hasOtherRunning(sessionId);
    if (!isSubagent && soleSession) {
      rejectAllPending("Stopped by user");
    }
    // Stop registered tool work first, but never interrupt sibling MultiIDE chats.
    const killReport = soleSession ? hardKillRuntime() : { skipped: true, reason: "other_sessions_running" };
    // F-01: never leave assistant.toolCalls without role:"tool" pairs after stop.
    closeOpenToolCalls("Stopped by user");
    // Always end with a clear assistant marker so the next turn has a valid transcript
    // (and disk save includes tools + "[Stopped by user]").
    const text = lastText?.trim()
      ? `${lastText.trim()}\n\n[Stopped by user]`
      : "[Stopped by user]";
    const messages = withAssistantMessage(text, undefined, lastReasoning);
    try {
      // Persist FULL stopped transcript (with synthetic tool closes + stop marker)
      if (!isSubagent && onMessagesChange) await onMessagesChange(messages);
    } catch {
      // Persist best-effort — still return a valid in-memory transcript.
    }
    return {
      text,
      messages,
      compactionResult,
            usage: usageTotals,
      contextTokens: currentContextTokens() || lastPromptTokens,
      stopped: true,
      reasoning: lastReasoning || undefined,
      killReport: killReport || undefined,
    };
  };

  const providerFailureResult = (error) => {
    error.recoveredMessages = workingMessages;
    error.usage = usageTotals;
    error.contextTokens = currentContextTokens() || lastPromptTokens;
    throw error;
  };

  const accumulateUsage = (usage, estimate) => {
    const effectiveUsage = tokenCountingMode === "auto" || !usage ? estimate : usage;
    if (!effectiveUsage) return null;
    usageTotals.promptTokens += effectiveUsage.promptTokens || 0;
    usageTotals.completionTokens += effectiveUsage.completionTokens || 0;
    usageTotals.totalTokens += effectiveUsage.totalTokens || effectiveUsage.promptTokens + effectiveUsage.completionTokens || 0;
    if (effectiveUsage.promptTokens) lastPromptTokens = effectiveUsage.promptTokens;
    if (effectiveUsage.estimated) usageTotals.estimated = true;
    return effectiveUsage;
  };

  const recordExternalUsage = (usage, estimate) => {
    const effectiveUsage = tokenCountingMode === "auto" || !usage ? estimate : usage;
    trackExternalUsage({ userDataPath, provider, model, usage: effectiveUsage });
  };

  /** Live context ring: emit after each model step and each finished tool (not only at turn end). */
  let lastContextEmitAt = 0;
  let lastEmittedContextTokens = 0;
  const emitContextUsage = (opts = {}) => {
    const estimated =
      typeof opts.estimated === "number"
        ? opts.estimated
        : countMessagesTokens(workingMessages) + systemPromptTokens + toolSchemaTokens;
    const contextTokens = Math.max(lastPromptTokens || 0, estimated || 0);
    if (!contextTokens) return;
    const now = Date.now();
    const force = Boolean(opts.force);
    const delta = Math.abs(contextTokens - lastEmittedContextTokens);
    if (!force && now - lastContextEmitAt < 400 && delta < 256) return;
    lastContextEmitAt = now;
    lastEmittedContextTokens = contextTokens;
    onProgress?.({
      type: "context_usage",
      contextTokens,
      estimated: Boolean(opts.forceEstimated || !lastPromptTokens || tokenCountingMode === "auto"),
    });
  };

  const onRetry = ({ attempt, retries, error }) => {
    onProgress?.({ type: "retry", attempt, maxRetries: retries, reason: error?.message });
  };

  const persistWorkingMessages = async () => {
    // Subagents don't write to the chat session history.
    if (isSubagent) return;
    if (onMessagesChange) await onMessagesChange(workingMessages);
  };

  const compactIfNeeded = async (reason, { force = false } = {}) => {
    const estimatedTokens = countMessagesTokens(workingMessages) + systemPromptTokens + toolSchemaTokens;
    const compactAt = Math.min(compactThreshold, contextLimit);
    const providerPromptTokens = tokenCountingMode === "provider" ? lastPromptTokens : 0;
    const pressure = Math.max(estimatedTokens, providerPromptTokens);
    if (!force && pressure <= compactAt) return false;

    onProgress?.({ type: "compact_start", reason: reason === "auto" ? "auto" : reason });
    try {
      const result = await compactMessages({
        provider,
        model,
        messages: workingMessages,
        keepRecent,
        onRetry,
        tokenCountingMode,
      });
      compactionResult = result;
      workingMessages = result.compactedMessages;
      await persistWorkingMessages();
      accumulateUsage(result.usage);
      onProgress?.({
        type: "compact_end",
        reason: reason === "auto" ? "auto" : reason,
        ok: true,
        tokensBefore: result.tokensBefore,
        tokensAfter: result.tokensAfter,
        removedCount: result.removedCount,
      });
      if (result.tokensAfter) lastPromptTokens = result.tokensAfter;
      emitContextUsage({ estimated: result.tokensAfter || undefined, forceEstimated: true });
      return true;
    } catch (error) {
      onProgress?.({
        type: "compact_end",
        reason: reason === "auto" ? "auto" : reason,
        ok: false,
        error: error?.message || String(error),
      });
      throw error;
    }
  };

  // Subagents may also pause for human ask_user / ask_otp (OTP, choices). Bridge is
  // keyed by toolCallId so parallel subagents can wait independently.
  const askUser = createAskUserHandler({ signal, sessionId: isSubagent ? null : sessionId });

  const fullToolContext = {
    ...toolContext,
    modelId: model?.id || toolContext?.modelId || null,
    modelName: model?.name || toolContext?.modelName || null,
    workTimer,
    onWorkTimer: () => {
      workTimerStore.set(workTimer, sessionId);
      onProgress?.({ type: "work_timer", ...workTimerStore.get() });
    },
    isSubagent: Boolean(isSubagent),
    // Chat tool levers: subagents spawned from this run inherit the switched-off tools.
    excludedToolNames: [...excludedToolSet],
    // Lets the think tool enforce stricter cycle content while the mode is locked on.
    thinkingMax: Boolean(thinkingMax),
    sessionId: sessionId || toolContext?.sessionId || null,
    chatId: sessionId || toolContext?.chatId || null,
    // Live transcript of this run — memory_search action=dig hands it to the digger.
    getMessages: () => workingMessages,
    onToolProgress: (payload) => {
      if (!payload || typeof payload !== "object") return;
      onProgress?.({ type: "tool_progress", ...payload });
    },
    askUser,
    // Shared code-impact turn session for automatic post-write checks.
    codeImpact: codeImpact || null,
    // Propagate abort so active tool work can stop promptly
    signal,
    compactHistory: async (keepRecent) => {
      // Always pair compact_start with compact_end (success or error).
      onProgress?.({ type: "compact_start", reason: "tool" });
      try {
        const result = await compactMessages({
          provider,
          model,
          messages: workingMessages,
          keepRecent,
          onRetry,
          tokenCountingMode,
          userDataPath,
        });
        compactionResult = result;
        workingMessages = result.compactedMessages;
        await persistWorkingMessages();
        accumulateUsage(result.usage);
        recordExternalUsage(result.usage);
        // The model reads the tool result: it has to learn that the summary did
        // not release it from the timer the user asked for.
        const timerStatus = getWorkTimerStatus(workTimer);
        onProgress?.({
          type: "compact_end",
          reason: "tool",
          ok: true,
          tokensBefore: result.tokensBefore,
          tokensAfter: result.tokensAfter,
          removedCount: result.removedCount,
        });
        return timerStatus.active
          ? {
              ...result,
              workTimer:
                `Still running: ${timerStatus.remainingMinutes} minute(s) left. Compaction does not cancel it - ` +
                "keep working against that deadline (work_timer action=status for the exact time).",
            }
          : result;
      } catch (error) {
        onProgress?.({
          type: "compact_end",
          reason: "tool",
          ok: false,
          error: error?.message || String(error),
        });
        throw error;
      }
    },
  };

  // Only the root agent can spawn subagents (depth gate also enforced in the handler).
  if (!isSubagent) {
    fullToolContext.spawnSubagent = createSpawnSubagentHandler({
      runAgentLoop: p03.runAgentLoop,
      provider,
      model,
      toolContext: fullToolContext,
      onProgress,
      signal,
      tokenCountingMode,
      maxContextTokens: contextLimit,
      autoCompactTokens: compactThreshold,
      depth: subagentDepth,
    });
  }

  // Subagents keep their own ceiling (250). The root chat only has the emergency
  // ceiling: the model decides when the turn ends, not a step counter.
  const iterationCap = isSubagent
    ? MAX_SUBAGENT_TOTAL_ITERATIONS
    : compactLoop
      ? Number.MAX_SAFE_INTEGER
      : MAX_TOTAL_ITERATIONS;
  const iterationLimit = Math.max(
    1,
    Math.min(maxIterations || iterationCap, iterationCap)
  );

  // An active immutable work timer outranks the normal iteration budget. Once it expires,
  // the usual cap applies again and the loop wraps up normally.
  for (
    let iteration = 0;
    iteration < iterationLimit || getWorkTimerStatus(workTimer).active;
    iteration += 1
  ) {
    if (signal?.aborted) return stoppedResult();

    // User messages pushed into the running turn: the model sees them on this
    // very step, right after the tool results it is already reasoning about.
    const injectedNow = typeof takeInjectedMessages === "function" ? takeInjectedMessages() : [];
    if (injectedNow.length) {
      workingMessages = [...workingMessages, ...injectedNow];
      await persistWorkingMessages();
    }

    // Re-check token usage before every model call, not just once up front —
    // a long streak of tool calls can grow the context well past the initial estimate.
    const compactedNow = await compactIfNeeded("auto");
    // Compaction replaces the transcript, never the run's work timer: after a
    // summary the model must know it is still on the clock or it stops early.
    const compactedTimer = compactedNow ? getWorkTimerStatus(workTimer) : { active: false, remainingMinutes: 0 };
    // Compaction lever: the summary replaced the history mid-task — tell the model
    // plainly to carry on, so the cycle (work → compact → work) never stalls.
    if (compactedNow && (compactedTimer.active || (compactLoop && iteration > 0))) {
      workingMessages = [
        ...workingMessages,
        {
          role: "user",
          content:
            "[AUTO-COMPACTION] The context reached this chat's compaction threshold and was compacted; the summary above " +
            "replaces the earlier history. This is not a new request. Continue the current task exactly where you left off " +
            "(re-read files if you need exact contents), do not restart finished steps and do not stop to ask — keep going until the task is done." +
            (compactedTimer.active
              ? ` The work_timer the user asked for is still running (${compactedTimer.remainingMinutes} minute(s) left) - compaction does not cancel it, so keep working against that deadline and use work_timer action=status for the exact time.`
              : ""),
        },
      ];
      await persistWorkingMessages();
    }

    // Claude Code loop semantics: after a tool batch the results go back to the model
    // and it decides on its own whether to keep working or answer. No synthetic
    // "continue" message is ever injected — the loop ends only when the model returns
    // a response with no tool calls (see the empty-toolCalls branch below).

    // Reload MCP tool schemas every model step so a server connected mid-turn works without restart.
    const toolsChanged = await refreshToolSchemas(false);
    if (toolsChanged) {
      onProgress?.({ type: "tools_refreshed", count: tools.length });
    } else if (sentToolsDirty) {
      syncSentTools();
    }
    sentToolsDirty = false;
    const conversation = [{ role: "system", content: systemPrompt }, ...workingMessages];
    const promptEstimate = countMessagesTokens(workingMessages) + systemPromptTokens + toolSchemaTokens;
    let result;
    let streamedText = false;
    // In locked mode the first model attempt may ignore the mandatory think tool
    // and draft an answer. Keep that draft private so the corrective retry cannot
    // produce two visible answers. Streaming starts only after a successful think.
    const suppressPreThinkAnswer = thinkingMax && thinkingMaxCycles < THINKING_MAX_REQUIRED_CYCLES;
    // Keep the exact streamed answer. Most adapters also return the complete
    // answer in result.text after the stream closes; without this we render the
    // same content once as deltas and again as a completed assistant message.
    // Declared at loop scope (not inside try) so the suffix logic below can
    // still read it when a provider error short-circuits the try block.
    let streamedContent = "";
    /** First reasoning delta of THIS model call starts a fresh live think block. */
    let reasoningStreamOpen = false;
    try {
      let pendingTextParts = [];
      let pendingReasoningParts = [];
      let pendingStreamChars = 0;
      let streamFlushTimer = null;
      const flushStreamDelta = () => {
        if (streamFlushTimer) clearTimeout(streamFlushTimer);
        streamFlushTimer = null;
        if (pendingTextParts.length === 0 && pendingReasoningParts.length === 0) return;
        const textDelta = pendingTextParts.length === 1
          ? pendingTextParts[0]
          : pendingTextParts.join("");
        const reasoningDelta = pendingReasoningParts.length === 1
          ? pendingReasoningParts[0]
          : pendingReasoningParts.join("");
        // DeepSeek reasoning: stream the text itself (not just a token count) so
        // the chat paints the think block immediately. Other providers stay
        // silent unless Thinking-max explicitly asked for a visible trace.
        if (reasoningDelta && surfaceNativeReasoning) {
          onProgress?.({
            type: "assistant_thinking",
            phase: "reasoning",
            text: reasoningDelta,
            delta: true,
            reset: !reasoningStreamOpen,
            tokenDelta: countTokens(reasoningDelta),
          });
          reasoningStreamOpen = true;
        }
        if (textDelta && !suppressPreThinkAnswer) {
          onProgress?.({ type: "assistant_text", text: textDelta, delta: true });
          streamedText = true;
          streamedContent += textDelta;
        }
        pendingTextParts = [];
        pendingReasoningParts = [];
        pendingStreamChars = 0;
      };
      const callStartedAt = Date.now();
      let callFirstTokenAt = 0;
      result = await adapter.execute({
        provider,
        model,
        messages: conversation,
        tools: sentTools,
        reasoningEffort,
        onRetry,
        signal,
        onDelta: ({ text, reasoning }) => {
          if (!callFirstTokenAt && (text || reasoning)) {
            callFirstTokenAt = Date.now();
            if (runStats.firstTokenMs == null) runStats.firstTokenMs = callFirstTokenAt - runStats.startedAt;
          }
          if (text) pendingTextParts.push(text);
          if (reasoning && surfaceNativeReasoning) pendingReasoningParts.push(reasoning);
          pendingStreamChars +=
            (text?.length || 0) + (surfaceNativeReasoning ? reasoning?.length || 0 : 0);
          // Preserve instant time-to-first-text, then batch the hot path.
          if (!streamedText && text && !suppressPreThinkAnswer) {
            flushStreamDelta();
          } else if (pendingStreamChars >= STREAM_DELTA_FORCE_CHARS) {
            flushStreamDelta();
          } else if (!streamFlushTimer) {
            streamFlushTimer = setTimeout(flushStreamDelta, STREAM_DELTA_FLUSH_MS);
          }
        },
      });
      if (streamFlushTimer) clearTimeout(streamFlushTimer);
      flushStreamDelta();
      const callEndedAt = Date.now();
      runStats.modelCalls += 1;
      runStats.modelMs += callEndedAt - callStartedAt;
      // Generation = first streamed token → end. Non-streaming calls count whole.
      runStats.generationMs += callEndedAt - (callFirstTokenAt || callStartedAt);
    } catch (error) {
      if (error?.name === "AbortError" || signal?.aborted) return stoppedResult();
      // The provider rejected the prompt as larger than its window: our token
      // estimate undershot the compaction threshold. Compact now (once per
      // overflow streak) and retry this step instead of failing the turn.
      if (isContextOverflowError(error) && !overflowCompacted && !streamedText) {
        overflowCompacted = true;
        await compactIfNeeded("overflow", { force: true });
        workingMessages = [
          ...workingMessages,
          {
            role: "user",
            content:
              "[AUTO-COMPACTION] The provider rejected the request: the context exceeded the model window, so the history " +
              "was compacted. This is not a new request. Continue the current task exactly where you left off.",
          },
        ];
        await persistWorkingMessages();
        continue;
      }
      providerFailureResult(error);
    }
    overflowCompacted = false;
    const usageEstimate = makeUsageEstimate(promptEstimate, result.text || "");
    accumulateUsage(result.usage, usageEstimate);
    recordExternalUsage(result.usage, usageEstimate);
    if (!result.usage?.promptTokens && promptEstimate) {
      lastPromptTokens = Math.max(lastPromptTokens || 0, promptEstimate);
    }
    // After every model reply (with or without tools) — live context ring
    emitContextUsage({ estimated: lastPromptTokens || promptEstimate });
    if (result.text) lastText = result.text;
    if (surfaceNativeReasoning && typeof result.reasoning === "string" && result.reasoning.trim()) {
      lastReasoning = result.reasoning;
    }
    const resultImages =
      Array.isArray(result.images) && result.images.length ? result.images : undefined;
    // Reasoning reaches the UI as a dedicated think block (streamed live above and
    // attached to the finished answer). Adapters still strip <think> tags from
    // saved answer text via normalizeModelOutput.
    // Stream mid-turn narration (tools still coming) and pure final answers into the UI
    // so the chat can paint text as soon as the model returns — not only after disk I/O.
    // A few upstreams return a final text snapshot in addition to deltas. Send
    // only a genuine suffix (or nothing when it exactly matches the streamed text).
    // This keeps final metadata/images visible without duplicating the answer.
    const finalText = result.text || "";
    const finalSuffix = streamedText && finalText.startsWith(streamedContent)
      ? finalText.slice(streamedContent.length)
      : streamedText && finalText === streamedContent
        ? ""
        : streamedText
          ? ""
          : finalText;
    const reasoningForUi = surfaceNativeReasoning ? result.reasoning || "" : "";
    if (
      !suppressPreThinkAnswer &&
      (finalSuffix || resultImages?.length || reasoningForUi)
    ) {
      onProgress?.({
        type: "assistant_text",
        text: finalSuffix,
        images: resultImages,
        reasoning: reasoningForUi,
        delta: streamedText && Boolean(finalSuffix),
      });
    }

    if (signal?.aborted) return stoppedResult();

    if (!result.toolCalls || result.toolCalls.length === 0) {
      // A message arrived while the model was writing its final answer: keep that
      // answer in the transcript and continue the same turn with the new request.
      const injectedLate = typeof takeInjectedMessages === "function" ? takeInjectedMessages() : [];
      if (injectedLate.length) {
        workingMessages = [
          ...workingMessages,
          { role: "assistant", content: result.text || "", reasoning_content: result.reasoning || "" },
          ...injectedLate,
        ];
        await persistWorkingMessages();
        emitContextUsage();
        continue;
      }
      if (thinkingMax && thinkingMaxCycles < THINKING_MAX_REQUIRED_CYCLES) {
        const nextCycle = thinkingMaxCycles + 1;
        const cycleFocus = getCycleDirective(nextCycle);
        workingMessages = [
          ...workingMessages,
          { role: "assistant", content: result.text || "", reasoning_content: result.reasoning || "" },
          {
            role: "user",
            content:
              `Thinking-max is locked ON. Deep-thinking cycle ${nextCycle}/${THINKING_MAX_REQUIRED_CYCLES} is mandatory before any final answer. ` +
              `${cycleFocus} Call the think tool now. Do not answer the user yet. ` +
              "Use the prior cycle and tool evidence; do not merely repeat it.",
          },
        ];
        await persistWorkingMessages();
        continue;
      }
      const workTimerStatus = getWorkTimerStatus(workTimer);
      if (workTimerStatus.active) {
        const nudge = buildWorkTimerNudge(workTimer);
        workingMessages = [
          ...workingMessages,
          { role: "assistant", content: result.text || "", reasoning_content: result.reasoning || "" },
          { role: "user", content: nudge },
        ];
        await persistWorkingMessages();
        emitContextUsage();
        onProgress?.({
          type: "work_timer_nudge",
          remainingSeconds: workTimerStatus.remainingSeconds,
          remainingMinutes: workTimerStatus.remainingMinutes,
        });
        continue;
      }
      // Code-impact: open blockers after writes → inject must_check nudge (capped).
      // Single authority: host nudgeCount; loop counter only mirrors for soft-allow footer.
      if (codeImpact && codeImpactNudgeCount < MAX_CODE_IMPACT_NUDGES) {
        const ci = codeImpact.beforeFinal();
        if (!ci.allowFinal && ci.nudge) {
          codeImpactNudgeCount = Math.max(
            codeImpactNudgeCount + 1,
            codeImpact.state?.nudgeCount || 0
          );
          workingMessages = [
            ...workingMessages,
            { role: "assistant", content: result.text || "", reasoning_content: result.reasoning || "" },
            { role: "user", content: ci.nudge },
          ];
          await persistWorkingMessages();
          emitContextUsage();
          onProgress?.({
            type: "code_impact_nudge",
            openBlockers: ci.openBlockers || 0,
            attempt: codeImpactNudgeCount,
          });
          continue;
        }
        // Soft-allow residual: surface abandoned blockers once in final text
        if (ci.softAllowed && ci.residualNote) {
          const textWithResidual = (result.text ? `${result.text}\n\n` : "") + ci.residualNote;
          emitContextUsage();
          onProgress?.({
            type: "code_impact_soft_allow",
            openBlockers: ci.openBlockers || 0,
          });
          return {
            text: textWithResidual,
            messages: withAssistantMessage(textWithResidual, undefined, result.reasoning),
            compactionResult,
                        usage: usageTotals,
            contextTokens: currentContextTokens() || lastPromptTokens,
            reasoning: surfaceNativeReasoning
              ? result.reasoning || lastReasoning || undefined
              : undefined,
          };
        }
      }
      emitContextUsage();
      return {
        text: result.text,
        messages: withAssistantMessage(result.text, resultImages, result.reasoning),
        images: resultImages,
        compactionResult,
                usage: usageTotals,
        contextTokens: currentContextTokens() || lastPromptTokens,
        reasoning: surfaceNativeReasoning
          ? result.reasoning || lastReasoning || undefined
          : undefined,
      };
    }
    const normalizedToolCalls = result.toolCalls.map((call, index) => {
      const originalId = call.id || call.name || "call";
      // Always unique across parallel subagents (same iteration/index would otherwise collide
      // and ask_user/ask_otp answers would resolve the wrong waiter).
      const uniq = `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 8)}`;
      const newId = `iter-${iteration}-tool-${index}-${originalId}-${uniq}`;
      // Re-key Gemini thought signatures under the id the transcript will use
      try {
        if (call.thoughtSignature || call.thought_signature) {
          const sig = call.thoughtSignature || call.thought_signature;
          const thoughtSigs = require("../../proxy/convert/thoughtSignatures.cjs");
          thoughtSigs.remember(newId, sig, {
            name: call.name,
            args: call.input,
          });
          if (call.id) thoughtSigs.remember(call.id, sig, { name: call.name, args: call.input });
        } else if (call.id) {
          const thoughtSigs = require("../../proxy/convert/thoughtSignatures.cjs");
          const existing = thoughtSigs.lookupByIdNameArgs(call.id, call.name, call.input);
          if (existing) {
            thoughtSigs.remember(newId, existing, { name: call.name, args: call.input });
            call = { ...call, thoughtSignature: existing };
          }
        }
      } catch {
        /* proxy module optional in some paths */
      }
      return {
        ...call,
        id: newId,
        name: hardNormalizeToolName(call.name, toolsSorted),
      };
    });
    // Per-response cap only (never cumulative): a long turn is not throttled here.
    const toolCalls = normalizedToolCalls.slice(0, MAX_TOOL_CALLS_PER_RESPONSE);
    if (toolCalls.length < normalizedToolCalls.length) {
      onProgress?.({
        type: "tool_limit",
        limit: MAX_TOOL_CALLS_PER_RESPONSE,
        attempted: normalizedToolCalls.length,
      });
    }

    workingMessages = [
      ...workingMessages,
      { role: "assistant", content: result.text || "", reasoning_content: result.reasoning || "", toolCalls },
    ];

    // Start the tool batch immediately. Persisting this half-turn first added a
    // synchronous disk round-trip before every call and made proxy tool loops
    // feel stalled; the complete assistant + tool transcript is saved below.
    // Execute tools. spawn_subagent calls in the same batch run in parallel and
    // the parent waits for every one before continuing — so the main agent never
    // "falls through" while subagents are still working.
    const runOneTool = async (call) => {
      const toolStartedAt = Date.now();
      // The chat card renders the demo picker from this event's input, so hand it
      // the payload resolved exactly the way the tool resolves it — a mangled
      // envelope would otherwise leave the human with nothing to click. Only the
      // progress copy is replaced: call.input stays the model's own arguments.
      let progressInput = call.input;
      if (call.name === "demo_design") {
        try {
          const { resolveDesignInput } = require("../../tools/demoDesign.cjs");
          const resolved = resolveDesignInput(call.input);
          if (resolved.variants.length) {
            progressInput = {
              ...(call.input || {}),
              title: resolved.title,
              question: resolved.question,
              variants: resolved.variants,
            };
          }
        } catch {
          /* keep the raw input */
        }
      }
      const isThink = call.name === "think";
      if (isThink) {
        onProgress?.({
          type: "assistant_thinking",
          phase: "start",
          processId: call.id,
          thinkCycle: Math.min(thinkingMaxCycles + 1, THINKING_MAX_REQUIRED_CYCLES),
          thinkCycleTarget: THINKING_MAX_REQUIRED_CYCLES,
          text: String(call.input?.focus || "Deep reasoning"),
          tokenDelta: countTokens(JSON.stringify(call.input || {})),
        });
      } else {
        onProgress?.({ type: "tool_start", toolCallId: call.id, name: call.name, input: progressInput });
      }
      // Pass abort signal so long-running tools can stop immediately
      const callContext = { ...fullToolContext, toolCallId: call.id, signal };
      let outcome;
      try {
        if (signal?.aborted) {
          outcome = { ok: false, error: "Stopped by user", aborted: true };
        } else if (isExcludedCall(call.name, excludedToolSet)) {
          // Lever off in this chat: the schema is gone, so refuse aliases/guesses too.
          outcome = {
            ok: false,
            error: `Tool "${call.name}" is disabled in this chat by the user (chat levers). Do not call it again; use the tools you have.`,
          };
        } else if (call.name === LOAD_TOOLS) {
          outcome = loadToolsOutcome(deferredTools, call.input);
          sentToolsDirty = true;
        } else {
          // A deferred tool called straight by name still runs; keep its schema from now on.
          if (deferredTools.isDeferred(call.name)) {
            deferredTools.load([call.name]);
            sentToolsDirty = true;
          }
          // Race the tool against abort so Stop does not wait for a stale operation.
          const work = (async () => {
            let o = await dispatch(call.name, call.input, callContext);
            if (!o.ok && /^Unknown tool:/i.test(String(o.error || ""))) {
              const retryName = hardNormalizeToolName(call.name, toolsSorted);
              if (retryName !== call.name) {
                call.name = retryName;
                o = await dispatch(call.name, call.input, callContext);
              }
            }
            return o;
          })();
          const abortWait =
            signal &&
            new Promise((resolve) => {
              if (signal.aborted) {
                resolve({ ok: false, error: "Stopped by user", aborted: true });
                return;
              }
              const onAb = () => {
                try {
                  signal.removeEventListener("abort", onAb);
                } catch {
                  /* */
                }
                resolve({ ok: false, error: "Stopped by user", aborted: true });
              };
              signal.addEventListener("abort", onAb, { once: true });
              // If work finishes first, clean listener via finally on race winner path
              work.finally(() => {
                try {
                  signal.removeEventListener("abort", onAb);
                } catch {
                  /* */
                }
              });
            });
          outcome = abortWait ? await Promise.race([work, abortWait]) : await work;
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        outcome = {
          ok: false,
          error: msg,
          aborted: error?.name === "AbortError" || signal?.aborted || /Stopped by user/i.test(msg),
        };
      }
      if (isThink) {
        onProgress?.({ type: "assistant_thinking", phase: "end", processId: call.id, ok: outcome.ok });
      } else {
        onProgress?.({
          type: "tool_end",
          toolCallId: call.id,
          name: call.name,
          ok: outcome.ok,
          result: outcome.ok ? outcome.data : outcome.error,
        });
      }
      runStats.toolCalls += 1;
      runStats.toolMs += Date.now() - toolStartedAt;
      return { call, outcome };
    };

    const emitContextAfterTools = () => {
      // Growing transcript estimate for the next model call (provider tokens update on next execute)
      emitContextUsage({ forceEstimated: true });
    };

    const outcomes = new Array(toolCalls.length);
    // Preserve dependency order around writes, but run each contiguous group of
    // read-only calls together. Models often emit grep/read/list/web calls in
    // one response; serialising those was needless proxy round-trip latency.
    const readOnlyToolNames = new Set(
      tools.filter((tool) => tool.isReadOnly === true).map((tool) => tool.name)
    );
    const spawnIndices = [];
    for (let i = 0; i < toolCalls.length; i += 1) {
      // Parallel: single spawn + batch (batch is one tool that runs many workers)
      if (
        toolCalls[i].name === "spawn_subagent" ||
        toolCalls[i].name === "spawn_subagent_batch"
      ) {
        spawnIndices.push(i);
      }
    }

    // All spawn_subagent / batch calls in this batch run concurrently (same model).
    // Parent waits for every one before any other tools or the next model step.
    if (spawnIndices.length) {
      const spawnResults = await Promise.all(
        spawnIndices.map(async (index) => {
          const entry = await runOneTool(toolCalls[index]);
          return { index, entry };
        })
      );
      for (const { index, entry } of spawnResults) {
        outcomes[index] = entry;
      }
      if (signal?.aborted) {
        // Flush tools that finished before stop; close the rest as synthetic errors.
        await appendToolOutcomes(outcomes);
        emitContextAfterTools();
        return stoppedResult();
      }
    }

    for (let i = 0; i < toolCalls.length; ) {
      if (
        toolCalls[i].name === "spawn_subagent" ||
        toolCalls[i].name === "spawn_subagent_batch"
      ) {
        i += 1;
        continue;
      }
      if (readOnlyToolNames.has(toolCalls[i].name)) {
        const batch = [];
        while (
          i < toolCalls.length &&
          !spawnIndices.includes(i) &&
          readOnlyToolNames.has(toolCalls[i].name)
        ) {
          batch.push(i);
          i += 1;
        }
        const entries = await Promise.all(batch.map((index) => runOneTool(toolCalls[index])));
        entries.forEach((entry, offset) => {
          outcomes[batch[offset]] = entry;
        });
      } else {
        outcomes[i] = await runOneTool(toolCalls[i]);
        i += 1;
      }
      if (signal?.aborted) {
        await appendToolOutcomes(outcomes);
        emitContextAfterTools();
        return stoppedResult();
      }
    }

    // Enrich successful writes with code_impact (coalesced batch) + credit read_file.
    // A batch is one reasoning round even if the model emitted duplicate think calls.
    // This forces fresh model feedback between the four mandatory perspectives.
    if (
      thinkingMax &&
      outcomes.some((entry) => entry?.call?.name === "think" && entry?.outcome?.ok)
    ) {
      thinkingMaxCycles = Math.min(thinkingMaxCycles + 1, THINKING_MAX_REQUIRED_CYCLES);
    }
    try {
      await enrichBatchWritesWithImpact(outcomes);
    } catch {
      /* keep original outcomes */
    }
    for (const entry of outcomes) {
      if (!entry?.call || !entry?.outcome) continue;
      try {
        noteReadFileForImpact(entry.call, entry.outcome);
      } catch {
        /* */
      }
    }

    // File-mutating tools can change the project tree / git status —
    // invalidate the cached system prompt so the *next* user turn is fresh.
    await appendToolOutcomes(outcomes);
    // Update context usage after tool results are on the transcript
    emitContextAfterTools();
    await persistWorkingMessages();
    emitContextAfterTools();
  }

  if (signal?.aborted) {
    return stoppedResult();
  }

  // Safety net: never return an empty/dead-end message. Force the model to stop
  // calling tools and produce a real final answer summarizing what happened.
  await compactIfNeeded("auto");
  // Include residual open blockers in wrap-up so max-iteration path does not silent-drop them
  let wrapNudge = WRAP_UP_NUDGE;
  if (codeImpact) {
    try {
      const open = codeImpact.getOpen?.() || [];
      const blockers = open.filter((o) => o.severity === "blocker");
      if (blockers.length) {
        wrapNudge +=
          "\n\n## code_impact open blockers (wrap-up)\n" +
          blockers
            .slice(0, 8)
            .map((o) => `- ${o.path} — ${o.reason}`)
            .join("\n");
      }
    } catch {
      /* */
    }
  }
  const wrapUpMessages = [...workingMessages, { role: "user", content: wrapNudge }];
  const finalConversation = [{ role: "system", content: systemPrompt }, ...wrapUpMessages];
  let finalResult;
  try {
    finalResult = await adapter.execute({
      provider,
      model,
      messages: finalConversation,
      tools: [],
      reasoningEffort,
      onRetry,
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError" || signal?.aborted) return stoppedResult();
    providerFailureResult(error);
  }
  accumulateUsage(finalResult.usage);
  recordExternalUsage(finalResult.usage);
  emitContextUsage({ estimated: lastPromptTokens || undefined });
  if (
    surfaceNativeReasoning &&
    typeof finalResult.reasoning === "string" &&
    finalResult.reasoning.trim()
  ) {
    lastReasoning = finalResult.reasoning;
  }
  let finalText = finalResult.text || "Reached the maximum number of steps without a final answer.";
  if (codeImpact) {
    try {
      const ci = codeImpact.beforeFinal();
      if (ci.softAllowed && ci.residualNote) {
        finalText = `${finalText}\n\n${ci.residualNote}`;
      } else if (ci.openBlockers > 0) {
        const open = codeImpact.getOpen?.() || [];
        const blockers = open.filter((o) => o.severity === "blocker").slice(0, 6);
        if (blockers.length) {
          finalText +=
            "\n\n## code_impact residual blockers\n" +
            blockers.map((o) => `- ${o.path} — ${o.reason}`).join("\n");
        }
      }
    } catch {
      /* */
    }
  }
  if (finalText) {
    onProgress?.({ type: "assistant_text", text: finalText });
  }

  return {
    text: finalText,
    messages: [
      ...wrapUpMessages,
      { role: "assistant", content: finalText, reasoning_content: lastReasoning || "" },
    ],
    compactionResult,
        usage: usageTotals,
    contextTokens: currentContextTokens() || lastPromptTokens,
    reasoning: lastReasoning || undefined,
  };
}
exports.runAgentLoopInner = runAgentLoopInner;
