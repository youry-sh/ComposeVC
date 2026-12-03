const fs = require("fs");
const path = require("path");
const webSearchConfig = require("../storage/webSearchConfig.cjs");

// urlscan.io — passive index of real browser scans (page title, domain, IP, server,
// ASN, country, TLS, status). Keyless search: 30 req/min per IP, 100 hits per page,
// last 30 days. Full scan reports (/result/) and DOM need an API key; screenshots don't.
const API = "https://urlscan.io/api/v1";
const PAGE_SIZE = 100;
const MAX_LIMIT = 10000;
const REQUEST_TIMEOUT_MS = 30000;
const MAX_RATE_WAIT_SECONDS = 65;

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener?.(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("Stopped by user"));
      },
      { once: true }
    );
  });

function quote(value) {
  const text = String(value).trim();
  if (/^".*"$/.test(text)) return text;
  return /[\s:()"\\/]/.test(text) ? `"${text.replaceAll('"', '\\"')}"` : text;
}

/**
 * Translate a Shodan-style query into urlscan query syntax so a failed `shodan`
 * search can be re-run here. Only fields urlscan really indexes are mapped:
 * http.html: is matched against page.title, product: against page.server +
 * page.title, and port:/vuln: are reported as dropped. Every substitution is
 * explained in `notes` so the caller never mistakes a guess for a real match.
 */
function translateShodanQuery(shodanQuery) {
  const map = {
    "http.title": "page.title",
    title: "page.title",
    hostname: "page.domain",
    domain: "page.domain",
    ip: "page.ip",
    net: "page.ip",
    org: "page.asnname",
    isp: "page.asnname",
    asn: "page.asn",
    country: "page.country",
    "http.server": "page.server",
    "ssl.cert.subject.cn": "page.domain",
    "ssl.cert.issuer.cn": "page.tlsIssuer",
    "http.status": "page.status",
  };
  const dropped = [];
  const notes = [];
  const tokens = String(shodanQuery || "").match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  const parts = [];
  for (const token of tokens) {
    const upper = token.toUpperCase();
    if (["AND", "OR", "NOT"].includes(upper)) {
      parts.push(upper);
      continue;
    }
    const negate = token.startsWith("-");
    const body = negate ? token.slice(1) : token;
    const colon = body.indexOf(":");
    if (colon < 0) {
      // A bare Shodan marker matches page HTML, which urlscan does not index; leading
      // wildcards are rejected for anonymous users, so match the title or the exact domain.
      const value = body.replace(/^"|"$/g, "");
      if (value) parts.push(`${negate ? "NOT " : ""}(page.title:${quote(value)} OR page.domain:${quote(value)})`);
      continue;
    }
    const field = body.slice(0, colon).toLowerCase();
    const value = body.slice(colon + 1).replace(/^"|"$/g, "");
    if (field === "http.html") {
      // Body HTML is not indexed by urlscan; page.title is the closest keyless signal.
      if (!value) {
        dropped.push(token);
        continue;
      }
      notes.push(`http.html:${value} is not indexed by urlscan — matched page.title instead`);
      parts.push(`${negate ? "NOT " : ""}page.title:${quote(value)}`);
      continue;
    }
    if (field === "product") {
      // Shodan's product: comes from the service banner; page.server only carries the HTTP
      // Server header (ollama sends none), so cover both the header and the page title.
      if (!value) {
        dropped.push(token);
        continue;
      }
      notes.push(`product:${value} has no urlscan banner field — matched page.server + page.title`);
      parts.push(`${negate ? "NOT " : ""}(page.server:${quote(value)} OR page.title:${quote(value)})`);
      continue;
    }
    const target = map[field];
    if (!target) {
      dropped.push(token);
      continue;
    }
    let normalized = value;
    if (field === "asn" && /^\d+$/.test(normalized)) normalized = `AS${normalized}`;
    if (field === "net" && normalized.includes("/")) normalized = quote(normalized);
    parts.push(`${negate ? "NOT " : ""}${target}:${normalized.startsWith('"') ? normalized : quote(normalized)}`);
  }
  // Drop operators left dangling by removed tokens.
  while (parts.length && ["AND", "OR"].includes(parts[parts.length - 1])) parts.pop();
  while (parts.length && ["AND", "OR"].includes(parts[0])) parts.shift();
  return { query: parts.join(" ").replace(/\b(AND|OR)\s+(AND|OR)\b/g, "$2"), dropped, notes };
}

/** Build the final query from the raw string plus the convenience field params (ANDed). */
function buildQuery(input) {
  const clauses = [];
  const raw = String(input.query ?? input.q ?? "").trim();
  if (raw) clauses.push(raw.includes(" OR ") ? `(${raw})` : raw);
  const fields = {
    title: "page.title",
    domain: "page.domain",
    ip: "page.ip",
    server: "page.server",
    asn: "page.asn",
    asnname: "page.asnname",
    country: "page.country",
    status: "page.status",
  };
  for (const [key, field] of Object.entries(fields)) {
    const value = input[key];
    if (value === undefined || value === null || String(value).trim() === "") continue;
    clauses.push(`${field}:${quote(value)}`);
  }
  const days = Number(input.days);
  if (Number.isFinite(days) && days > 0) clauses.push(`date:>now-${Math.min(Math.round(days), 3650)}d`);
  return clauses.join(" AND ");
}

async function request(url, apiKey, signal) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const headers = { Accept: "application/json", "User-Agent": "ComposeVC-urlscan/1.0" };
  if (apiKey) headers["API-Key"] = apiKey;
  const response = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  const body = await response.json().catch(() => null);
  const rate = {
    remaining: Number(response.headers.get("x-rate-limit-remaining")),
    resetAfter: Number(response.headers.get("x-rate-limit-reset-after")),
    limit: Number(response.headers.get("x-rate-limit-limit")),
  };
  return { status: response.status, ok: response.ok, body, rate };
}

/** GET with rate-limit awareness: waits out a 429 (bounded) and retries twice. */
async function requestWithRetry(url, apiKey, signal, warnings) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await request(url, apiKey, signal);
    if (res.status !== 429) return res;
    const wait = Math.min(MAX_RATE_WAIT_SECONDS, Math.max(5, res.rate.resetAfter || 60));
    warnings.push(`rate limited (HTTP 429) — waiting ${wait}s`);
    await sleep(wait * 1000, signal);
  }
  throw new Error("urlscan rate limit not released after 3 attempts — wait a minute or add an API key");
}

function apiError(res) {
  const message = res.body?.message || res.body?.description || res.body?.warning || "";
  if (res.status === 400) return `Bad query syntax (HTTP 400): ${String(message).slice(0, 300)}`;
  if (res.status === 401 || res.status === 403) return `Access denied (HTTP ${res.status})${message ? `: ${message}` : ""} — this filter needs a urlscan account/API key (Settings → Web search)`;
  if (res.status === 404) return "Not found (HTTP 404) — scan uuid unknown, private, or not finished yet";
  return `HTTP ${res.status}${message ? `: ${message}` : ""}`;
}

function compactHit(hit) {
  const page = hit.page || {};
  const task = hit.task || {};
  return {
    url: page.url || task.url || "",
    domain: page.domain || task.domain || "",
    apexDomain: page.apexDomain || task.apexDomain || "",
    ip: page.ip || "",
    title: page.title || "",
    status: page.status || "",
    server: page.server || "",
    asn: page.asn || "",
    asnname: page.asnname || "",
    country: page.country || "",
    ptr: page.ptr || "",
    tlsIssuer: page.tlsIssuer || "",
    domainAgeDays: page.domainAgeDays ?? null,
    apexDomainAgeDays: page.apexDomainAgeDays ?? null,
    scannedAt: task.time || "",
    uuid: hit._id || task.uuid || "",
    screenshot: hit.screenshot || "",
    report: hit._id ? `https://urlscan.io/result/${hit._id}/` : "",
  };
}

function top(hits, key, n = 10) {
  const counts = new Map();
  for (const hit of hits) {
    const value = hit[key];
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([value, count]) => ({ value, count }));
}

async function save(context, kind, label, data) {
  const userDataPath = context.userDataPath || context.toolContext?.userDataPath || null;
  if (!userDataPath) return {};
  try {
    const dir = path.join(userDataPath, "urlscan-results");
    await fs.promises.mkdir(dir, { recursive: true });
    const slug = String(label || kind).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60) || kind;
    const filePath = path.join(dir, `${kind}-${slug}-${Date.now()}.json`);
    await fs.promises.writeFile(filePath, JSON.stringify({ ...data, savedAt: new Date().toISOString() }, null, 2), "utf8");
    return { savedPath: filePath, savedDir: dir };
  } catch {
    return {}; // persistence is best-effort; results remain in the response
  }
}

async function search(input, context, apiKey) {
  const query = buildQuery(input);
  if (!query) throw new Error("query (or one of title/domain/ip/server/asn/asnname/country/status) is required");
  const limit = Math.max(1, Math.min(MAX_LIMIT, Number(input.limit ?? 100) || 100));
  const unique = ["domain", "ip", "url", "none"].includes(input.unique) ? input.unique : "domain";
  const warnings = [];
  const seen = new Set();
  const hits = [];
  let total = null;
  let searchAfter = typeof input.search_after === "string" && input.search_after ? input.search_after : null;
  let rawSeen = 0;
  let pages = 0;
  let lastSort = null;

  while (hits.length < limit) {
    const params = new URLSearchParams({ q: query, size: String(PAGE_SIZE) });
    if (searchAfter) params.set("search_after", searchAfter);
    const res = await requestWithRetry(`${API}/search/?${params}`, apiKey, context.signal, warnings);
    if (!res.ok) {
      if (pages === 0) throw new Error(apiError(res));
      warnings.push(`page ${pages + 1}: ${apiError(res)} — returning what was collected`);
      break;
    }
    pages += 1;
    if (total === null && typeof res.body?.total === "number") total = res.body.total;
    const list = Array.isArray(res.body?.results) ? res.body.results : [];
    rawSeen += list.length;
    for (const raw of list) {
      const hit = compactHit(raw);
      const key = unique === "none" ? hit.uuid : hit[unique] || hit.uuid;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push(hit);
      if (hits.length >= limit) break;
    }
    // `has_more` is always false for anonymous calls — a full page is the only reliable signal.
    if (list.length < PAGE_SIZE) break;
    if (total !== null && rawSeen >= total) break;
    lastSort = list[list.length - 1]?.sort;
    if (!Array.isArray(lastSort)) break;
    searchAfter = lastSort.join(",");
    // Stay under the per-minute budget instead of hitting 429 mid-run.
    if (res.rate.remaining <= 1 && res.rate.resetAfter > 0) {
      const wait = Math.min(MAX_RATE_WAIT_SECONDS, res.rate.resetAfter + 1);
      warnings.push(`rate budget exhausted — waiting ${wait}s before page ${pages + 1}`);
      await sleep(wait * 1000, context.signal);
    } else {
      await sleep(1100, context.signal);
    }
  }

  const result = {
    ok: true,
    query,
    limit,
    unique,
    total,
    count: hits.length,
    pages,
    next_search_after: hits.length >= limit && Array.isArray(lastSort) ? lastSort.join(",") : null,
    summary: {
      uniqueDomains: new Set(hits.map((h) => h.domain).filter(Boolean)).size,
      uniqueIps: new Set(hits.map((h) => h.ip).filter(Boolean)).size,
      topCountries: top(hits, "country"),
      topAsn: top(hits, "asnname"),
      topServers: top(hits, "server"),
      topTitles: top(hits, "title"),
    },
    hits,
    warnings,
    keyUsed: Boolean(apiKey),
    note:
      "urlscan.io passive index of real browser scans (keyless window: last 30 days). `total` counts scans, " +
      "not unique hosts; hits are de-duplicated by `unique`. Screenshots open without a key.",
  };
  Object.assign(result, await save(context, "search", query, result));
  return result;
}

async function result(input, context, apiKey) {
  const uuid = String(input.uuid || "").trim().match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
  if (!uuid) throw new Error("uuid is required (from a search hit or a urlscan.io/result/<uuid>/ link)");
  const warnings = [];
  const res = await requestWithRetry(`${API}/result/${uuid}/`, apiKey, context.signal, warnings);
  if (!res.ok || res.body?.warning) {
    throw new Error(
      res.body?.warning
        ? `${res.body.warning} — full scan reports need a urlscan API key (Settings → Web search). The screenshot is still available: https://urlscan.io/screenshots/${uuid}.png`
        : apiError(res)
    );
  }
  const body = res.body || {};
  const lists = body.lists || {};
  const cap = (list, n = 50) => (Array.isArray(list) ? list.slice(0, n) : []);
  const out = {
    ok: true,
    uuid,
    page: body.page || {},
    task: body.task || {},
    verdicts: body.verdicts?.overall || {},
    stats: { requests: body.stats?.requests ?? null, uniqIPs: body.stats?.uniqIPs ?? null, uniqCountries: body.stats?.uniqCountries ?? null },
    lists: {
      ips: cap(lists.ips),
      domains: cap(lists.domains),
      servers: cap(lists.servers),
      asns: cap(lists.asns),
      countries: cap(lists.countries),
      urls: cap(lists.urls, 100),
      linkDomains: cap(lists.linkDomains),
      certificates: cap(lists.certificates, 20),
      hashes: cap(lists.hashes, 20),
    },
    screenshot: `https://urlscan.io/screenshots/${uuid}.png`,
    dom: `https://urlscan.io/dom/${uuid}/`,
    report: `https://urlscan.io/result/${uuid}/`,
    warnings,
  };
  Object.assign(out, await save(context, "result", uuid, { ...out, raw: body }));
  return out;
}

module.exports = {
  name: "urlscan",
  description:
    "urlscan.io passive web intelligence — the go-to ALTERNATIVE to `shodan` when Shodan fails, returns 0 hosts, " +
    "or the question is about websites (titles, domains, servers, hosting) rather than open ports. Keyless: " +
    "30 searches/min, 100 hits per page, last 30 days, auto-pagination up to 10000 with rate-limit waits. " +
    "action=search (default): Elasticsearch query string over page.title, page.domain, page.apexDomain, page.ip, " +
    "page.server, page.status, page.asn, page.asnname, page.country, page.tlsIssuer, page.url, domain:, date: — " +
    "or use the convenience params title/domain/ip/server/asn/asnname/country/status/days (ANDed). Returns " +
    "de-duplicated hits (url, domain, ip, title, server, asn, country, scan time, screenshot, report) plus a " +
    "summary (top countries/ASNs/servers/titles). action=result uuid=… returns the full scan report (requests, " +
    "IPs, domains, certificates, verdicts; needs a urlscan API key). action=translate converts a Shodan query to " +
    "urlscan syntax. Every search/result is saved to <userData>/urlscan-results/ (savedPath in the result).",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["search", "result", "translate"], description: "search (default) | result | translate" },
      query: {
        type: "string",
        description:
          "urlscan query, e.g. page.title:\"New API\", page.domain:*.example.com, page.ip:\"1.2.3.0/24\", " +
          "page.server:nginx* AND page.country:DE, page.asn:AS13335, date:>now-7d. Quote values with spaces; " +
          "use AND/OR/NOT and wildcards *. For action=translate: the Shodan query to convert.",
      },
      q: { type: "string", description: "Alias of query" },
      title: { type: "string", description: "Shortcut → page.title:\"…\"" },
      domain: { type: "string", description: "Shortcut → page.domain:… (wildcards ok: *.example.com)" },
      ip: { type: "string", description: "Shortcut → page.ip:… (IP or CIDR)" },
      server: { type: "string", description: "Shortcut → page.server:… (e.g. nginx*, cloudflare)" },
      asn: { type: "string", description: "Shortcut → page.asn:AS… (e.g. AS13335)" },
      asnname: { type: "string", description: "Shortcut → page.asnname:\"…\" (hosting/org name)" },
      country: { type: "string", description: "Shortcut → page.country:XX (ISO-2)" },
      status: { type: "string", description: "Shortcut → page.status:… (HTTP status, e.g. 200)" },
      days: { type: "number", description: "Only scans from the last N days (adds date:>now-Nd)" },
      limit: { type: "number", description: "Max unique hits to return, 1–10000 (default 100). Each 100 costs one request." },
      unique: {
        type: "string",
        enum: ["domain", "ip", "url", "none"],
        description: "De-duplicate hits by domain (default), ip, url, or none (every scan).",
      },
      search_after: { type: "string", description: "Continue a previous search: pass its next_search_after." },
      uuid: { type: "string", description: "action=result: scan uuid or a urlscan.io/result/<uuid>/ URL" },
    },
  },
  async execute(input = {}, context = {}) {
    const action = input.action || (input.uuid && !input.query ? "result" : "search");
    if (action === "translate") {
      const translated = translateShodanQuery(input.query ?? input.q);
      return { ok: true, shodanQuery: input.query ?? input.q ?? "", ...translated };
    }
    const apiKey = webSearchConfig.effectiveConfig(context?.userDataPath).urlscan_api_key;
    if (action === "result") return result(input, context, apiKey);
    return search(input, context, apiKey);
  },
  translateShodanQuery,
};
