const { loadCheerio, ONION_TIMEOUT_MS } = require("./default-ports.cjs");
const { torRequest } = require("./tor-request.cjs");
const { decodeDuckDuckGoLink, normalizeOnionHref } = require("./is-junk-result-url.cjs");


function parseDdgResults(html, baseUrl, maxResults = 10) {
  const cheerio = loadCheerio();
  if (!cheerio) return [];
  const $ = cheerio.load(html);
  const rows = [];
  $(".result").each((_, element) => {
    if (rows.length >= maxResults) return;
    const anchor = $(element).find("a.result__a").first();
    const href = decodeDuckDuckGoLink(anchor.attr("href") || "");
    if (!href) return;
    rows.push({
      title: anchor.text(),
      url: normalizeOnionHref(href, baseUrl),
      snippet: $(element).find(".result__snippet").first().text(),
    });
  });
  return rows;
}


/**
 * Torch renders results server-side: `.result` → `.result-title a`,
 * `.result-url`, `.result-desc/.result-excerpt`. Verified live 2026-11-06.
 */
function parseTorchResults(html, baseUrl, maxResults = 10) {
  const cheerio = loadCheerio();
  if (!cheerio) return [];
  const $ = cheerio.load(html);
  const rows = [];
  $(".result").each((_, element) => {
    if (rows.length >= maxResults) return;
    const anchor = $(element).find(".result-title a, h2 a, h3 a").first();
    const href = anchor.attr("href") || "";
    if (!href) return;
    rows.push({
      title: anchor.text(),
      url: normalizeOnionHref(href, baseUrl),
      snippet:
        $(element).find(".result-desc, .result-excerpt").first().text() ||
        $(element).find(".result-url").first().text(),
    });
  });
  return rows;
}


/**
 * OnionLand wraps every organic hit in `/r?s=<token>` (302 → real address) and
 * mixes ads under `/ads/click`. The parser keeps only organic rows; redirects
 * are resolved afterwards so the caller sees real hosts.
 */
function parseOnionLandResults(html, baseUrl, maxResults = 10) {
  const cheerio = loadCheerio();
  if (!cheerio) return [];
  const $ = cheerio.load(html);
  const rows = [];
  const seen = new Set();
  $('.tbb-results a[href]').each((_, element) => {
    if (rows.length >= maxResults) return;
    const href = $(element).attr("href") || "";
    if (!href.startsWith("/r?") || href.includes("/ads/")) return;
    const url = normalizeOnionHref(href, baseUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const title = $(element).text();
    const card = $(element).closest("div").parent();
    const snippet = card.length ? card.text().replace(title, " ") : "";
    rows.push({ title, url, snippet: snippet.slice(0, 400) });
  });
  return rows;
}


/** Resolve `/r?s=` wrappers in small parallel batches (302 Location). */
async function resolveIndexLinks(rows, proxy, options = {}) {
  const limit = Math.min(rows.length, options.limit || 8);
  const timeoutMs = options.timeoutMs || ONION_TIMEOUT_MS;
  const resolved = rows.slice();
  const batchSize = 4;
  for (let start = 0; start < limit; start += batchSize) {
    const batch = [];
    for (let i = start; i < Math.min(start + batchSize, limit); i += 1) {
      const row = rows[i];
      batch.push(
        (async () => {
          try {
            const probe = await torRequest(row.url, proxy, { timeoutMs, maxBytes: 20_000 });
            const location = probe.headers?.location;
            if (location && /^https?:\/\//i.test(String(location))) {
              resolved[i] = { ...row, url: String(location), redirected: true };
            }
          } catch {
            /* keep the wrapper link: it still works in a browser */
          }
        })()
      );
    }
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(batch);
  }
  return resolved;
}

/** Ad/tracking links that indexes put next to real results. */
const AD_PATH_RE = /\/(advertising|advertise|ads?|promos?|promotion|sponsor)(\/|$)|[?&](site|ref|utm_|aff|affiliate)=/i;

const GENERIC_RESULT_TITLE = /^\s*(advertising|advertise|advertisement|sponsor(ed)?|promoted|ads?)\s*$/i;


function isAdResultUrl(url) {
  return AD_PATH_RE.test(String(url || ""));
}
module.exports = { parseDdgResults, parseTorchResults, parseOnionLandResults, resolveIndexLinks, AD_PATH_RE, GENERIC_RESULT_TITLE, isAdResultUrl };
