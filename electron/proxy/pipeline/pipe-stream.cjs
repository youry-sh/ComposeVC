const { writeSseHeaders, guard, createStreamWatchdog, sendSse, isRetryableOutcome, sendSseDone } = require("./00-requires.cjs");
const { operationalErrorMessage } = require("./ensure-boot.cjs");
const { consumeUpstreamSse } = require("./consume-upstream-sse.cjs");


async function pipeStream({
  upstream,
  res,
  converter,
  provider,
  model,
  clientModel,
  toolNameMap,
  onLog,
  openaiBody,
  guardCfg,
  guardMeta,
  headersWritten = false,
  idleTimeoutMs,
}) {
  // SSE headers are written lazily on the first real chunk. Until then the
  // response is still a plain HTTP response, so a dead account can be retried.
  const headerState = { written: Boolean(headersWritten) };
  const ensureHeaders = () => {
    if (headerState.written || res.headersSent) {
      headerState.written = true;
      return;
    }
    headerState.written = true;
    writeSseHeaders(res);
  };
  const state = converter.createStreamState
    ? converter.createStreamState(clientModel || model, { toolNameMap })
    : {};
  const usageHolder = { usage: null };
  const cfg = guard.normalizeGuardConfig(guardCfg);
  const streamScanner = cfg.enabled
    ? guard.createStreamScanner(openaiBody || {}, cfg)
    : null;
  const watchdog = createStreamWatchdog({
    idleTimeoutMs,
    retryCleanEmpty: true,
  });
  const streamCtx = {
    res,
    converter,
    state,
    provider,
    usageHolder,
    streamScanner,
    rawEvents: [],
    guardBlocked: { value: false },
    clientModel: clientModel || model,
    onLog,
    guardMeta: guardMeta || {},
    watchdog,
    ensureHeaders,
  };
  let streamError = null;
  try {
    await consumeUpstreamSse(upstream, streamCtx);
  } catch (e) {
    streamError = e;
  } finally {
    watchdog.dispose();
  }
  const outcome = watchdog.outcome(streamError);
  // Prefer converter stream state usage when chunks never carried usage fields
  if (!usageHolder.usage && state?.usage) {
    usageHolder.usage = state.usage;
  }

  // Final scan pass (covers late tool args / trailing content)
  if (streamScanner && !streamCtx.guardBlocked.value) {
    const decision = streamScanner.finalize();
    if (decision.findings?.length) {
      guard.activity.record({
        ...decision,
        model: clientModel || model,
        providerId: guardMeta?.providerId,
        account: guardMeta?.account,
        stream: true,
      });
    }
    if (decision.action === "block") {
      streamCtx.guardBlocked.value = true;
      onLog?.({
        level: "error",
        msg: `🛡 Guard BLOCKED stream (finalize): ${(decision.findings || [])
          .map((f) => f.ruleId)
          .slice(0, 6)
          .join(", ")}`,
        model: clientModel || model,
        guard: decision,
      });
      ensureHeaders();
      sendSse(res, guard.blockSseChunk(decision, { model: clientModel || model }));
    } else if (decision.action === "scrub" && decision.findings?.length) {
      onLog?.({
        level: "warn",
        msg: `🛡 Guard SCRUBBED stream: ${(decision.findings || [])
          .map((f) => f.ruleId)
          .slice(0, 6)
          .join(", ")}${decision.changed || streamScanner.scrubbed ? " (fragments cut)" : ""}`,
        model: clientModel || model,
        guard: decision,
      });
    } else if (decision.action === "alert" && decision.findings?.length) {
      onLog?.({
        level: "warn",
        msg: `🛡 Guard ALERT stream: ${(decision.findings || [])
          .map((f) => f.ruleId)
          .slice(0, 6)
          .join(", ")}`,
        model: clientModel || model,
        guard: decision,
      });
    }
  }

  // Never close the SSE stream silently. When nothing usable reached the client
  // the caller may still failover to another account (headers are sent lazily).
  if (!streamCtx.guardBlocked.value && isRetryableOutcome(outcome)) {
    onLog?.({
      level: "error",
      msg: `✗ stream ${outcome.kind}: ${operationalErrorMessage(outcome.message)} (bytes=${outcome.bytes}, elapsed=${outcome.elapsedMs}ms)${streamCtx.rawEvents.length ? `; upstream sample: ${streamCtx.rawEvents.join(" | ")}` : ""}`, 
      model: clientModel || model,
    });
    return { usage: usageHolder.usage || null, outcome, delivered: false };
  }

  if (outcome.kind === "truncated") {
    // Nothing reached the client yet (headers still unwritten) — treat as a dead
    // account and let the caller failover to the next key with the full request,
    // so the answer keeps flowing instead of silently cutting at N chunks.
    const nothingSent = !headerState.written && !res.headersSent;
    if (nothingSent) {
      onLog?.({
        level: "error",
        msg: `✗ stream truncated before delivery: ${operationalErrorMessage(outcome.message)} — retrying on next account (bytes=${outcome.bytes}, elapsed=${outcome.elapsedMs}ms)`,
        model: clientModel || model,
      });
      return { usage: usageHolder.usage || null, outcome, delivered: false };
    }
    onLog?.({
      level: "warn",
      msg: `⚠ stream truncated: ${outcome.message} — sending finish_reason=length to client`,
      model: clientModel || model,
    });
    ensureHeaders();
    sendSse(res, {
      id: `chatcmpl-truncated-${Date.now()}`,
      object: "chat.completion.chunk",
      created: Math.floor(Date.now() / 1000),
      model: clientModel || model,
      choices: [{ index: 0, delta: {}, finish_reason: "length" }],
    });
  }

  ensureHeaders();
  sendSseDone(res);
  return { usage: usageHolder.usage || null, outcome, delivered: true };
}
module.exports = { pipeStream };
