const { loadCheerio } = require("./default-ports.cjs");
const { JUNK_URL_RE, RESULT_FARM, RESULT_ABUSE_PATTERNS } = require("./onion-indexes.cjs");


/** Wiki edit/diff/history pages and similar non-sources. */
function isJunkResultUrl(url) {
  return JUNK_URL_RE.test(String(url || ""));
}


/** "Fresh onion links / Hidden Wiki" style directories, not sources. */
function isFarmResult(title, url) {
  return RESULT_FARM.test(`${title || ""} ${url || ""}`);
}


/** Fetched pages get the narrowest possible guard: abuse material only. */
function looksAbusive(text) {
  const sample = String(text || "").slice(0, 4000);
  return RESULT_ABUSE_PATTERNS.some((pattern) => pattern.test(sample));
}


/** Tor removed v2 onion addresses in 2021 — say so instead of "proxy Failure". */
function isV2Onion(host) {
  const name = String(host || "").toLowerCase().replace(/\.onion$/, "");
  return /^[a-z2-7]{16}$/.test(name);
}


/**
 * Turn transport noise into an actionable hint. SOCKS5 reply codes arrive as
 * text from socks-proxy-agent ("Socks5 proxy rejected connection - Failure"),
 * so they are mapped back to what actually happened.
 */
function explainTorError(message, host) {
  const text = String(message || "");
  if (isV2Onion(host)) {
    return {
      code: "onion-v2-removed",
      hint: "That is a v2 onion address; Tor removed v2 services in 2021. Look for the v3 address (56 characters).",
    };
  }
  if (/Socks5.*(Failure|not allowed)/i.test(text)) {
    return {
      code: "socks-failure",
      hint: "The proxy refused the CONNECT: the address is invalid, blocked by policy, or the service has no descriptor. Check the address length (56 chars) and try the site's v3 mirror.",
    };
  }
  if (/HostUnreachable|host unreachable/i.test(text)) {
    return {
      code: "onion-unreachable",
      hint: "The onion service is not publishing descriptors right now — it is down or moved. Try another mirror, or verify the address.",
    };
  }
  if (/ConnectionRefused|connection refused/i.test(text)) {
    return { code: "connection-refused", hint: "The target refused the connection (wrong port or service down)." };
  }
  if (/Network is unreachable|TTL expired/i.test(text)) {
    return { code: "network-unreachable", hint: "The Tor circuit could not reach the network; retry — chains rotate." };
  }
  if (/EPROTO|SSL|TLS|handshake|certificate/i.test(text)) {
    return {
      code: "tls-handshake",
      hint: "TLS handshake failed on an onion host. Self-signed certificates are already accepted, so this is the server rejecting the client — retry over http:// on the same host.",
    };
  }
  return { code: "transport", hint: null };
}


function decodeDuckDuckGoLink(href) {
  try {
    const parsed = new URL(href, "https://duckduckgo.com");
    const target = parsed.searchParams.get("uddg");
    if (target) return decodeURIComponent(target);
    return parsed.toString();
  } catch {
    return href;
  }
}


function normalizeOnionHref(href, base) {
  let raw = String(href || "").trim();
  if (!raw) return "";
  if (raw.startsWith("//")) raw = `https:${raw}`;
  try {
    const absolute = new URL(raw, base);
    const redirect = absolute.searchParams.get("redirect_url") || absolute.searchParams.get("uddg");
    if (redirect) return decodeURIComponent(redirect);
    return absolute.toString();
  } catch {
    return "";
  }
}


/**
 * Result-block parsers for the two onion indexes. Exported because the markup
 * changes without notice — fixtures keep the mapping honest without a Tor node.
 */
function parseAhmiaResults(html, baseUrl, maxResults = 10) {
  const cheerio = loadCheerio();
  if (!cheerio) return [];
  const $ = cheerio.load(html);
  const rows = [];
  $("li.result, .result").each((_, element) => {
    if (rows.length >= maxResults) return;
    const anchor = $(element).find("h4 a").first();
    const href = anchor.attr("href") || "";
    if (!href) return;
    rows.push({
      title: anchor.text(),
      url: normalizeOnionHref(href, baseUrl),
      snippet: $(element).find(".snippet, p").first().text(),
    });
  });
  return rows;
}
module.exports = { isJunkResultUrl, isFarmResult, looksAbusive, isV2Onion, explainTorError, decodeDuckDuckGoLink, normalizeOnionHref, parseAhmiaResults };
