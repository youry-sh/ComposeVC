const { ONION_TIMEOUT_MS } = require("./default-ports.cjs");
const { fetchWithRedirects } = require("./tor-request.cjs");
const { AUTO_ENGINES, ONION_INDEXES, INDEX_SELF_HOSTS, isDisallowedResult } = require("./onion-indexes.cjs");
const { explainTorError, parseAhmiaResults, isJunkResultUrl, isFarmResult } = require("./is-junk-result-url.cjs");
const { parseTorchResults, parseOnionLandResults, parseDdgResults, resolveIndexLinks, isAdResultUrl } = require("./parse-ddg-results.cjs");
const { parseResultAreaLinks, queryTokens, isIndexNavUrl, isGenericResultTitle, matchesQuery } = require("./is-index-nav-url.cjs");
const { mergeSearchPayloads } = require("./merge-search-payloads.cjs");


async function torSearch(query, proxy, options = {}) {
  const clean = String(query || "").trim();
  if (!clean) throw new Error("'query' is required");
  const requested = String(options.engine || "auto").toLowerCase();
  const order =
    requested === "auto"
      ? AUTO_ENGINES
      : ONION_INDEXES[requested]
        ? [requested]
        : AUTO_ENGINES;
  const maxResults = Math.min(Math.max(Number(options.maxResults) || 10, 1), 25);
  const attempts = [];
  let lastError = null;
  /** Kept when an engine answered but every row was noise — better than a throw. */
  let emptyPayload = null;
  /** Auto mode merges every index that answered; explicit engine returns one. */
  const collected = [];

  for (const engineKey of order) {
    const engine = ONION_INDEXES[engineKey];
    if (!engine) continue;
    let response;
    try {
      // eslint-disable-next-line no-await-in-loop
      response = await fetchWithRedirects(engine.url(clean), proxy, {
        timeoutMs: options.timeoutMs || ONION_TIMEOUT_MS,
        maxBytes: 3 * 1024 * 1024,
      });
    } catch (error) {
      lastError = error;
      attempts.push(`${engineKey}: ${explainTorError(error?.message, engine.host).hint || "transport error"}`);
      continue;
    }

    const jsOnly = engine.jsOnly || /non-JavaScript|enable JavaScript|requires JavaScript/i.test(response.body);
    if (jsOnly) {
      attempts.push(`${engineKey}: JavaScript-only results page`);
      if (requested !== "auto") {
        return {
          ok: false,
          engineUnavailable: true,
          error: "engine-unavailable",
          engine: engineKey,
          label: engine.label,
          query: clean,
          status: response.status,
          hint: `${engine.label} serves a JavaScript-only results page, so it cannot be used by this tool. Use engine=torch (onion index) or engine=ddg (clearnet index over Tor).`,
        };
      }
      continue;
    }

    const raw =
      engineKey === "torch"
        ? parseTorchResults(response.body, response.url, maxResults)
        : engineKey === "onionland"
          ? parseOnionLandResults(response.body, response.url, maxResults)
          : engineKey === "ddg"
            ? parseDdgResults(response.body, response.url, maxResults)
            : parseAhmiaResults(response.body, response.url, maxResults);
    let rows = raw.length ? raw : parseResultAreaLinks(response.body, response.url, maxResults);
    if (engine.resolveLinks && rows.length) {
      // OnionLand hides the target behind /r?s=: resolve a handful in parallel.
      rows = await resolveIndexLinks(rows, proxy, {
        limit: Math.min(rows.length, maxResults),
        timeoutMs: options.timeoutMs || ONION_TIMEOUT_MS,
      });
    }

    const results = [];
    const seen = new Set();
    const seenOnionHosts = new Set();
    let filteredOut = 0;
    let droppedJunk = 0;
    let droppedAds = 0;
    let droppedIrrelevant = 0;
    const tokens = queryTokens(clean);
    let onionCount = 0;
    for (const row of rows) {
      if (results.length >= maxResults) break;
      let host = "";
      try {
        host = new URL(row.url).hostname;
      } catch {
        continue;
      }
      if (!row.url || seen.has(row.url)) {
        droppedJunk += 1;
        continue;
      }
      if (INDEX_SELF_HOSTS.has(host)) {
        droppedJunk += 1;
        continue;
      }
      const title = String(row.title || "").replace(/\s+/g, " ").trim().slice(0, 200) || host;
      const snippet = String(row.snippet || "").replace(/\s+/g, " ").trim().slice(0, 400);
      // Wiki edit/diff/history pages, directory farms, duplicate onion hosts:
      // noise, not evidence.
      if (isJunkResultUrl(row.url) || isFarmResult(title, row.url) || isIndexNavUrl(row.url)) {
        droppedJunk += 1;
        continue;
      }
      // Index advertising slots (TorDex "Advertising", tordex…?site=torch) are
      // not answers — they appear even when the query matched nothing.
      if (isAdResultUrl(row.url) || isGenericResultTitle(title)) {
        droppedAds += 1;
        continue;
      }
      // A result must share at least one meaningful term with the query;
      // otherwise a nonsense query "finds" whatever banner the index shows.
      if (!matchesQuery(tokens, title, row.url, snippet)) {
        droppedIrrelevant += 1;
        continue;
      }
      const onion = /\.onion$/i.test(host);
      if (onion && seenOnionHosts.has(host)) {
        droppedJunk += 1;
        continue;
      }
      if (isDisallowedResult(title, row.url, snippet, { onion })) {
        filteredOut += 1;
        continue;
      }
      seen.add(row.url);
      if (onion) {
        seenOnionHosts.add(host);
        onionCount += 1;
      }
      results.push({
        title,
        url: row.url,
        host,
        kind: onion ? "onion" : "clearnet",
        onion,
        snippet,
        ...(row.redirected ? { resolvedFromIndex: true } : {}),
      });
    }

    attempts.push(`${engineKey}: ${results.length} usable`);
    if (!results.length) {
      if (rows.length) {
        // The index answered, but everything it returned was filtered out:
        // that is a result, not an unavailable engine. In auto mode keep going
        // (another index may have clean rows) and fall back to this payload.
        const payload = {
          ok: true,
          engine: engineKey,
          engineUsed: engineKey,
          label: engine.label,
          indexKind: engine.kind,
          query: clean,
          status: response.status,
          count: 0,
          onionCount: 0,
          clearnetCount: 0,
          filteredOut,
          droppedJunk,
          droppedAds,
          droppedIrrelevant,
          results: [],
          elapsedMs: response.elapsedMs,
          note: `All ${rows.length} result(s) were dropped (${filteredOut} safety, ${droppedJunk} wiki/farm/duplicate, ${droppedAds} ad slot, ${droppedIrrelevant} no query term). Reformulate the query or use archives/datasets.`,
        };
        if (requested !== "auto") return payload;
        if (!emptyPayload) emptyPayload = payload;
        lastError = new Error(`${engine.label}: every result was noise or filtered`);
        continue;
      }
      lastError = new Error(`${engine.label} returned no usable results`);
      continue;
    }

    const payload = {
      ok: true,
      engine: engineKey,
      engineUsed: engineKey,
      label: engine.label,
      indexKind: engine.kind,
      query: clean,
      status: response.status,
      count: results.length,
      onionCount,
      clearnetCount: results.length - onionCount,
      filteredOut,
      droppedJunk,
      droppedAds,
      droppedIrrelevant,
      results,
      elapsedMs: response.elapsedMs,
      ...(filteredOut || droppedJunk || droppedAds || droppedIrrelevant
        ? {
            note: [
              filteredOut
                ? `${filteredOut} result(s) dropped by the safety filter (abuse material, darknet shop fronts or illegal-goods commerce)`
                : "",
              droppedJunk
                ? `${droppedJunk} dropped as noise (wiki edit/diff pages, directory farms, duplicate onion hosts)`
                : "",
              droppedAds ? `${droppedAds} index ad slot(s) dropped` : "",
              droppedIrrelevant ? `${droppedIrrelevant} dropped: no query term matched` : "",
            ]
              .filter(Boolean)
              .join("; "),
          }
        : {}),
    };
    if (requested === "auto") {
      collected.push(payload);
      if (results.length >= maxResults) break;
      continue;
    }
    return payload;
  }

  if (collected.length) return mergeSearchPayloads(collected, clean, maxResults);
  if (emptyPayload) return emptyPayload;
  const reason = lastError ? String(lastError.message || lastError) : "no engine answered";
  const error = new Error(`onion search failed — ${reason}`);
  error.attempts = attempts;
  error.engineUnavailable = true;
  throw error;
}
module.exports = { torSearch };
