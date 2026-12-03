const { loadCheerio } = require("./default-ports.cjs");
const { normalizeOnionHref } = require("./is-junk-result-url.cjs");
const { GENERIC_RESULT_TITLE, isAdResultUrl } = require("./parse-ddg-results.cjs");


/** Search/result pages are navigation, not sources (e.g. an index's own /search?q=…). */
function isIndexNavUrl(url) {
  const raw = String(url || "");
  if (!raw) return false;
  if (/[?&](q|query|search)=/i.test(raw)) return true;
  try {
    return /^\/(search|results?|find|lookup)\b/i.test(new URL(raw).pathname);
  } catch {
    return false;
  }
}


function isGenericResultTitle(title) {
  return GENERIC_RESULT_TITLE.test(String(title || ""));
}


const QUERY_STOPWORDS = new Set([
  "onion", "onions", "darknet", "dark", "web", "site", "sites", "link", "links", "url", "urls",
  "address", "addresses", "official", "verified", "real", "mirror", "mirrors", "service",
  "the", "and", "for", "with", "from", "about", "best", "top", "how", "what", "where", "who",
  "find", "search", "get", "list",
]);


function queryTokens(query) {
  return String(query || "")
    .toLowerCase()
    .split(/[^a-z0-9а-яё]+/i)
    .filter((token) => token.length >= 3 && !QUERY_STOPWORDS.has(token));
}


/**
 * A result must contain at least one meaningful query term in its title,
 * snippet or hostname. The URL path/query is deliberately excluded: an index
 * echoing the query back in a /search?q=… link would otherwise "match" itself.
 */
function matchesQuery(tokens, title, url, snippet) {
  if (!tokens.length) return true;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  const haystack = `${title || ""} ${snippet || ""} ${host}`.toLowerCase();
  return tokens.some((token) => haystack.includes(token));
}


/**
 * Strict fallback for pages whose known markup produced nothing: only anchors
 * inside a results container are considered, never header/footer ads. This is
 * what used to surface TorDex's "Advertising" banner for nonsense queries.
 */
function parseResultAreaLinks(html, baseUrl, maxResults = 10) {
  const cheerio = loadCheerio();
  if (!cheerio) return [];
  const $ = cheerio.load(html);
  const rows = [];
  const scope = $(".results, #results, .tbb-results, .search-results, .result-list, .results-list, .card-body .result").first();
  if (!scope.length) return [];
  scope.find("a[href]").each((_, element) => {
    if (rows.length >= maxResults) return;
    const href = normalizeOnionHref($(element).attr("href") || "", baseUrl);
    if (!/\.onion(\/|$)/i.test(href) || isAdResultUrl(href)) return;
    const text = $(element).text();
    const parent = $(element).closest("li, div").first().text();
    rows.push({ title: text, url: href, snippet: String(parent || "").slice(0, 400) });
  });
  return rows;
}


/** Unscoped onion-link sweep — kept for pages with unknown markup. */
function parseOnionLinks(html, baseUrl, maxResults = 10) {
  const cheerio = loadCheerio();
  if (!cheerio) return [];
  const $ = cheerio.load(html);
  const rows = [];
  $("a[href]").each((_, element) => {
    if (rows.length >= maxResults) return;
    const href = normalizeOnionHref($(element).attr("href") || "", baseUrl);
    if (!/\.onion(\/|$)/i.test(href)) return;
    const text = $(element).text();
    const parent = $(element).closest("li, div").first().text();
    rows.push({ title: text, url: href, snippet: String(parent || "").slice(0, 400) });
  });
  return rows;
}
module.exports = { isIndexNavUrl, isGenericResultTitle, QUERY_STOPWORDS, queryTokens, matchesQuery, parseResultAreaLinks, parseOnionLinks };
