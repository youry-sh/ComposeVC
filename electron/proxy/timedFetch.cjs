"use strict";
/**
 * fetch() with a default deadline. Auth / token refresh / usage / model-catalog
 * requests used plain fetch() with no timeout: if a provider endpoint stalled,
 * the chat request that triggered it (token refresh, catalog warm-up) hung
 * forever. Callers that pass their own `signal` keep full control.
 * Never use this for streaming chat responses.
 */
const DEFAULT_TIMEOUT_MS = 20000;

function timedFetch(url, opts = {}) {
  if (opts && opts.signal) return globalThis.fetch(url, opts);
  return globalThis.fetch(url, { ...(opts || {}), signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS) });
}

module.exports = timedFetch;
module.exports.timedFetch = timedFetch;
module.exports.DEFAULT_TIMEOUT_MS = DEFAULT_TIMEOUT_MS;
