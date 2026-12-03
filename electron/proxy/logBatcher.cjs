/**
 * logBatcher — coalesce high-frequency proxy logs into debounced batches so the
 * renderer never receives one IPC event per line (that churns React renders and
 * freezes the UI while the proxy stream is active).
 *
 * Usage:
 *   const batcher = createLogBatcher((batch) => broadcast("proxy:log/batch", { entries: batch }));
 *   batcher.push(logEntry);   // cheap, non-blocking
 *   batcher.flush();          // force-flush (before shutdown / immediately)
 *
 * The batch callback receives an ARRAY of log entries. A fixed frame + debounce
 * cap keeps both throughput and latency predictable under heavy failover loops.
 */

function createLogBatcher(emitBatch, opts = {}) {
  if (typeof emitBatch !== "function") {
    throw new TypeError("createLogBatcher: emitBatch must be a function");
  }
  const options = opts && typeof opts === "object" ? opts : {};
  const maxBatch = Math.max(1, Number(options.maxBatch) || 50);
  const flushMs = Math.max(10, Number(options.flushMs) || 120);
  const maxQueued = Math.max(maxBatch, Number(options.maxQueued) || 500);

  let queue = [];
  let timer = null;
  let inFlight = 0; // entries already handed to microtasks, not yet emitted

  function push(entry) {
    if (entry === undefined || entry === null) return; // nothing renderable to deliver
    queue.push(entry);
    if (queue.length >= maxQueued) {
      flush();
      return;
    }
    if (!timer) {
      timer = setTimeout(flush, flushMs);
      if (typeof timer.unref === "function") timer.unref();
    }
  }

  function flush() {
    if (!queue.length) {
      // Nothing to send — only a stray timer can be left over.
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return 0;
    }
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const batch = queue;
    queue = [];
    for (let i = 0; i < batch.length; i += maxBatch) {
      const slice = batch.slice(i, i + maxBatch);
      inFlight += slice.length;
      // One emit per slice, scheduled so the renderer can keep up and we never
      // block the main process Event Loop on a massive array in one IPC send.
      queueMicrotask(() => {
        try {
          emitBatch(slice);
        } catch {
          /* a failing consumer must not break the batch chain or the main process */
        } finally {
          inFlight = Math.max(0, inFlight - slice.length);
        }
      });
    }
    return batch.length;
  }

  // size() counts queued plus already-scheduled entries: reporting 0 while a batch
  // sits in a microtask hides real pending work from shutdown/diagnostics checks.
  return { push, flush, size: () => queue.length + inFlight };
}

module.exports = { createLogBatcher };
