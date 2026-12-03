const { sendSse, isCapacityErrorMessage, guard } = require("./00-requires.cjs");
const { upstreamErrorMessage } = require("./ensure-boot.cjs");
const { mergeUsage, pickUsageFromChunk } = require("./pick-usage-from-chunk.cjs");


function processSseLines(
  lines,
  dataBuf,
  {
    res,
    converter,
    state,
    provider,
    usageHolder,
    streamScanner,
    guardBlocked,
    clientModel,
    onLog,
    guardMeta,
    watchdog,
    ensureHeaders,
    rawEvents,
  }
) {
  const emitToClient = (payload) => {
    ensureHeaders?.();
    sendSse(res, payload);
  };
  const emit = () => {
    if (guardBlocked?.value) {
      dataBuf.length = 0;
      return;
    }
    if (!dataBuf.length) return;
    const eventType = dataBuf.eventType || "";
    const raw = dataBuf.join("\n");
    dataBuf.length = 0;
    dataBuf.eventType = "";
    if (!raw || raw === "[DONE]") return;
    let json;
    try {
      json = JSON.parse(raw);
      if (eventType && json && typeof json === "object" && !json.type) {
        json = { ...json, type: eventType };
      }
    } catch {
      if (Array.isArray(rawEvents) && rawEvents.length < 4) {
        rawEvents.push(`non-json:${raw.slice(0, 800)}`);
      }
      return;
    }
    const streamError =
      json?.error ||
      (json?.type === "error" ? json.error || json : null) ||
      (json?.object === "error" ? json : null);
    if (streamError) {
      const err = new Error(upstreamErrorMessage(json));
      err.code = isCapacityErrorMessage(err.message)
        ? "UPSTREAM_CAPACITY"
        : "UPSTREAM_STREAM_ERROR";
      err.upstreamPayload = json;
      throw err;
    }
    if (Array.isArray(rawEvents) && rawEvents.length < 4) {
      rawEvents.push(JSON.stringify(json).slice(0, 800));
    }
    const parsed = provider?.parseStreamData ? provider.parseStreamData(json) : json;
    // Capture usage once per event (prefer converter output / final state over
    // re-merging the same object thrice — still max-merge, never sum chunks).
    if (usageHolder && parsed?.usage) {
      usageHolder.usage = mergeUsage(usageHolder.usage, parsed.usage);
    }
    const chunks = converter?.streamEvent ? converter.streamEvent(parsed, state) : [parsed];
    for (const ch of chunks || []) {
      if (!ch) continue;
      if (guardBlocked?.value) break;
      const u = pickUsageFromChunk(ch);
      if (usageHolder && u) usageHolder.usage = mergeUsage(usageHolder.usage, u);

      // Inline Guard scan on each OpenAI chunk before client receives it
      let outChunk = ch;
      if (streamScanner) {
        const decision = streamScanner.ingestChunk(ch);
        if (decision.action === "block") {
          guardBlocked.value = true;
          guard.activity.record({
            ...decision,
            model: clientModel,
            providerId: guardMeta?.providerId,
            account: guardMeta?.account,
            stream: true,
          });
          onLog?.({
            level: "error",
            msg: `🛡 Guard BLOCKED mid-stream: ${(decision.findings || [])
              .map((f) => f.ruleId)
              .slice(0, 6)
              .join(", ")}`,
            model: clientModel,
            guard: decision,
          });
          emitToClient(guard.blockSseChunk(decision, { model: clientModel }));
          return;
        }
        // scrub: rewrite chunk in place, never abort the stream
        if (decision.chunk) outChunk = decision.chunk;
        if (decision.action === "scrub" && decision.changed) {
          // activity recorded once at finalize; avoid flooding mid-stream
        }
      }

      watchdog?.onClientChunk(outChunk);
      emitToClient(outChunk);
    }
    // Final state.usage (Anthropic message_delta etc.) wins as latest snapshot
    if (usageHolder && state?.usage) {
      usageHolder.usage = mergeUsage(usageHolder.usage, state.usage);
    }
  };
  const processLine = (line) => {
    if (guardBlocked?.value) return false;
    if (line.startsWith("event:")) {
      dataBuf.eventType = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      const payload = line.slice(5).trimStart();
      if (dataBuf.length && /^\s*[\[{]/.test(payload)) emit();
      dataBuf.push(payload);
    } else if (line.trim() === "") {
      emit();
    } else if (line.startsWith("{")) {
      dataBuf.push(line);
      emit();
    }
    return !guardBlocked?.value;
  };

  // A stream chunk commonly holds many SSE frames. Scanning it directly avoids a
  // regex split and a short-lived array/string allocation for every upstream read.
  // Return only the unfinished last line; callers append the next decoded bytes.
  if (typeof lines === "string") {
    let start = 0;
    while (start < lines.length) {
      const nl = lines.indexOf("\n", start);
      if (nl < 0) return { emit, tail: lines.slice(start) };
      const end = nl > start && lines.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
      if (!processLine(lines.slice(start, end))) return { emit, tail: "" };
      start = nl + 1;
    }
    return { emit, tail: "" };
  }

  for (const line of lines) {
    if (!processLine(line)) break;
  }
  return { emit, tail: "" };
}
module.exports = { processSseLines };
