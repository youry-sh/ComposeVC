

/**
 * Search an onion index through Tor.
 *
 * `engine=auto` (default) tries a real onion index first (Torch) and falls back
 * to DuckDuckGo's onion front-end. A JavaScript-only engine is returned as
 * `engine-unavailable`, never as an empty successful result set, and rows that
 * match the abuse/commerce filters are dropped before they reach the model.
 */
/**
 * Auto mode: every index that answered contributes its rows, merged in engine
 * order with onion-host de-duplication. The caller sees which indexes answered.
 */
function mergeSearchPayloads(payloads, query, maxResults = 10) {
  const results = [];
  const seenUrl = new Set();
  const seenOnionHost = new Set();
  const engines = [];
  let onionCount = 0;
  let filteredOut = 0;
  let droppedJunk = 0;
  let droppedAds = 0;
  let droppedIrrelevant = 0;

  for (const payload of payloads) {
    engines.push({
      engine: payload.engine,
      label: payload.label,
      count: payload.count || 0,
      elapsedMs: payload.elapsedMs || 0,
    });
    filteredOut += payload.filteredOut || 0;
    droppedJunk += payload.droppedJunk || 0;
    droppedAds += payload.droppedAds || 0;
    droppedIrrelevant += payload.droppedIrrelevant || 0;
    for (const row of payload.results || []) {
      if (results.length >= maxResults) break;
      if (!row?.url || seenUrl.has(row.url)) continue;
      if (row.onion && seenOnionHost.has(row.host)) continue;
      seenUrl.add(row.url);
      if (row.onion) {
        seenOnionHost.add(row.host);
        onionCount += 1;
      }
      results.push(row);
    }
  }

  const mergedFrom = engines
    .filter((entry) => entry.count > 0)
    .map((entry) => `${entry.label} (${entry.count})`)
    .join(" + ");
  const noteBits = [
    mergedFrom ? `merged: ${mergedFrom}` : "no index returned usable rows",
    `${onionCount} onion / ${results.length - onionCount} clearnet`,
  ];
  if (filteredOut) {
    noteBits.push(`${filteredOut} dropped by the safety filter (abuse/darknet commerce)`);
  }
  if (droppedJunk) {
    noteBits.push(`${droppedJunk} dropped as noise (wiki edits, farms, duplicate hosts)`);
  }
  if (droppedAds) {
    noteBits.push(`${droppedAds} index ad slot(s) dropped`);
  }
  if (droppedIrrelevant) {
    noteBits.push(`${droppedIrrelevant} dropped: no query term matched`);
  }

  return {
    ok: true,
    engine: "auto",
    engineUsed: "auto",
    enginesUsed: engines,
    label: engines.map((entry) => entry.label).join(" + ") || "auto",
    indexKind: "mixed",
    query,
    status: payloads[0]?.status ?? null,
    count: results.length,
    onionCount,
    clearnetCount: results.length - onionCount,
    filteredOut,
    droppedJunk,
    droppedAds,
    droppedIrrelevant,
    results,
    elapsedMs: engines.reduce((max, entry) => Math.max(max, entry.elapsedMs || 0), 0),
    note: noteBits.join("; "),
  };
}
module.exports = { mergeSearchPayloads };
