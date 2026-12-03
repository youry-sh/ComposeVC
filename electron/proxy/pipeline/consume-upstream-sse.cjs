const { processSseLines } = require("./process-sse-lines.cjs");


async function consumeUpstreamSse(upstream, ctx) {
  const { res, converter, state, provider, usageHolder, watchdog } = ctx;
  // Web ReadableStream
  if (upstream.body && typeof upstream.body.getReader === "function") {
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const dataBuf = [];
    const onWatchdogAbort = () => {
      reader.cancel().catch(() => {});
    };
    watchdog?.signal?.addEventListener?.("abort", onWatchdogAbort, { once: true });
    try {
      while (true) {
        if (ctx.guardBlocked?.value || watchdog?.isAborted()) {
          try {
            await reader.cancel();
          } catch {
            /* */
          }
          break;
        }
        const { done, value } = await reader.read();
        if (done) break;
        watchdog?.onBytes(value?.byteLength ?? value?.length ?? 0);
        // Parse complete SSE lines in one pass. This is the hot path: avoid
        // split(/\r?\n/) allocating an array for every network chunk.
        const parsed = processSseLines(
          buffer + decoder.decode(value, { stream: true }),
          dataBuf,
          ctx
        );
        buffer = parsed.tail;
      }
    } finally {
      watchdog?.signal?.removeEventListener?.("abort", onWatchdogAbort);
    }
    // Flush a possible final multi-byte UTF-8 sequence before processing the tail.
    if (!ctx.guardBlocked?.value) {
      const finalText = decoder.decode();
      if (finalText) buffer += finalText;
    }
    if (!ctx.guardBlocked?.value && buffer.trim()) {
      processSseLines([buffer], dataBuf, ctx);
    }
    if (!ctx.guardBlocked?.value) {
      processSseLines([], dataBuf, ctx).emit();
    }
    return;
  }

  // Node.js Readable body — stream line-by-line as data arrives
  if (upstream.body && typeof upstream.body[Symbol.asyncIterator] === "function") {
    let buffer = "";
    const dataBuf = [];
    for await (const chunk of upstream.body) {
      if (ctx.guardBlocked?.value || watchdog?.isAborted()) break;
      const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      watchdog?.onBytes(Buffer.byteLength(text));
      const parsed = processSseLines(buffer + text, dataBuf, ctx);
      buffer = parsed.tail;
    }
    if (!ctx.guardBlocked?.value && buffer.trim()) {
      processSseLines([buffer], dataBuf, ctx);
    }
    if (!ctx.guardBlocked?.value) {
      processSseLines([], dataBuf, ctx).emit();
    }
    return;
  }

  const textBody = await streamToString(upstream);
  watchdog?.onBytes(Buffer.byteLength(textBody || ""));
  const dataBuf = [];
  const parsed = processSseLines(textBody, dataBuf, ctx);
  if (parsed.tail.trim()) processSseLines([parsed.tail], dataBuf, ctx);
  processSseLines([], dataBuf, ctx).emit();
}


async function streamToString(upstream) {
  if (typeof upstream.text === "function") {
    try {
      return await upstream.text();
    } catch {
      /* */
    }
  }
  if (!upstream.body) return "";
  const chunks = [];
  for await (const chunk of upstream.body) {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
  }
  return chunks.join("");
}
module.exports = { consumeUpstreamSse, streamToString };
