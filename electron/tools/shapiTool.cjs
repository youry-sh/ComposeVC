const fs = require("fs");
const path = require("path");
const webSearchConfig = require("../storage/webSearchConfig.cjs");

// shapi — the official Shodan REST API (api.shodan.io), key-authenticated.
// Unlike the keyless `shodan` facet-scraper tool, this one talks to the real API
// and needs a key (Settings → Web search, or SHODAN_API_KEY). It exposes the full
// surface: host lookup, search + count, on-demand scanning, DNS, account/plan,
// query directory, filters/tokens, protocols and ports.
const API = "https://api.shodan.io";
const REQUEST_TIMEOUT_MS = 30000;
// Shodan's default rate limit is 1 request/second. Space multi-page/batch calls.
const PACING_MS = 1100;
const SEARCH_PAGE_SIZE = 100;
const MAX_SEARCH_RESULTS = 1000;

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

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_RE = /^[0-9a-f:]+:[0-9a-f:]+$/i;

function isIp(value) {
  const v = String(value || "").trim();
  return IPV4_RE.test(v) || IPV6_RE.test(v);
}

/** Resolve the Shodan key, or throw the exact "no key" guidance the task wants. */
function requireKey(context) {
  const cfg = webSearchConfig.effectiveConfig(context?.userDataPath);
  const key = String(cfg.shodan_api_key || "").trim();
  if (!key) {
    throw new Error(
      "Shodan API key is not set. Add it in Settings → Web search → Shodan (shapi), " +
        "or set the SHODAN_API_KEY environment variable. Get a key at https://account.shodan.io/. " +
        "The keyless `shodan` tool stays available without a key."
    );
  }
  return key;
}

function buildUrl(endpoint, key, params = {}) {
  const url = new URL(`${API}${endpoint}`);
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(name, String(value));
  }
  url.searchParams.set("key", key);
  return url.toString();
}

/** Human message for a Shodan error status; never leaks the key. */
function describeError(status, body, endpoint) {
  const message =
    (body && typeof body === "object" && (body.error || body.message)) ||
    (typeof body === "string" ? body.slice(0, 300) : "") ||
    "";
  switch (status) {
    case 401:
      return /credit/i.test(message)
        ? `Insufficient Shodan credits (HTTP 401): ${message}. This key's query/scan credits are used up — wait for the monthly reset or upgrade the plan. Credit-free actions (host, count, dns_*, account, ports, protocols) still work.`
        : `Shodan rejected the API key (HTTP 401)${message ? `: ${message}` : ""}. Check the key in Settings → Web search → Shodan.`;
    case 403:
      return `Access denied (HTTP 403)${message ? `: ${message}` : ""} — this endpoint needs a paid membership or is not available on the current plan.`;
    case 404:
      return `Not found (HTTP 404)${message ? `: ${message}` : ""} — no data for this IP/host, an unknown id, or an invalid IP.`;
    case 429:
      return `Rate limit hit (HTTP 429)${message ? `: ${message}` : ""} — Shodan allows ~1 request/second. Retry after a short pause.`;
    case 400:
      return `Bad request (HTTP 400)${message ? `: ${message}` : ""} — check the query/filter syntax.`;
    default:
      return `Shodan API error (HTTP ${status})${message ? `: ${message}` : ""} on ${endpoint}.`;
  }
}

/**
 * GET/POST the Shodan API. Returns parsed JSON (or raw text for plain responses).
 * Throws a descriptive Error on non-2xx so the agent sees what actually happened.
 */
async function call(endpoint, key, { params = {}, method = "GET", form = null, signal } = {}) {
  const url = buildUrl(endpoint, key, params);
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const init = {
    method,
    headers: { Accept: "application/json", "User-Agent": "ComposeVC-shapi/1.0" },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  if (form) {
    init.headers["Content-Type"] = "application/x-www-form-urlencoded";
    init.body = new URLSearchParams(form).toString();
  }
  const response = await fetch(url, init);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text; // /tools/myip returns a bare quoted string; keep as-is
  }
  if (!response.ok) throw new Error(describeError(response.status, body, endpoint));
  return body;
}

/** Persist a result to <userData>/shapi-results/ (best-effort). */
async function save(context, kind, label, data) {
  const userDataPath = context?.userDataPath || context?.toolContext?.userDataPath || null;
  if (!userDataPath) return {};
  try {
    const dir = path.join(userDataPath, "shapi-results");
    await fs.promises.mkdir(dir, { recursive: true });
    const slug =
      String(label || kind)
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60) || kind;
    const filePath = path.join(dir, `${kind}-${slug}-${Date.now()}.json`);
    await fs.promises.writeFile(
      filePath,
      JSON.stringify({ ...data, savedAt: new Date().toISOString() }, null, 2),
      "utf8"
    );
    return { savedPath: filePath, savedDir: dir };
  } catch {
    return {}; // persistence is best-effort; results remain in the response
  }
}

/** Trim a full host banner record down to the fields that matter for triage. */
function compactService(entry = {}) {
  return {
    port: entry.port,
    transport: entry.transport || "tcp",
    product: entry.product || "",
    version: entry.version || "",
    module: entry._shodan?.module || "",
    cpe: Array.isArray(entry.cpe23) ? entry.cpe23 : entry.cpe || [],
    hostnames: entry.hostnames || [],
    ssl: entry.ssl
      ? {
          versions: entry.ssl.versions || [],
          jarm: entry.ssl.jarm || "",
          issuer: entry.ssl.cert?.issuer?.CN || entry.ssl.cert?.issuer?.O || "",
          subject: entry.ssl.cert?.subject?.CN || "",
          expired: entry.ssl.cert?.expired ?? null,
        }
      : null,
    vulns: entry.vulns ? Object.keys(entry.vulns) : [],
    timestamp: entry.timestamp || "",
    // A short banner excerpt; the full banner stays in the saved file.
    banner: typeof entry.data === "string" ? entry.data.slice(0, 500) : "",
  };
}

function compactHost(host = {}) {
  return {
    ip: host.ip_str || "",
    ports: host.ports || [],
    hostnames: host.hostnames || [],
    domains: host.domains || [],
    org: host.org || "",
    isp: host.isp || "",
    asn: host.asn || "",
    os: host.os || null,
    country: host.country_name || host.country_code || "",
    city: host.city || "",
    tags: host.tags || [],
    vulns: Array.isArray(host.vulns) ? host.vulns : host.vulns ? Object.keys(host.vulns) : [],
    lastUpdate: host.last_update || "",
    services: Array.isArray(host.data) ? host.data.map(compactService) : [],
  };
}

function parseFacets(input) {
  const raw = String(input.facets || "").trim();
  return raw || undefined;
}

// ───────────────────────────── actions ─────────────────────────────

async function hostInfo(input, context, key) {
  const ip = String(input.ip || input.target || "").trim();
  if (!isIp(ip)) throw new Error("ip is required and must be a valid IPv4/IPv6 address");
  const params = {};
  if (input.history === true) params.history = "true";
  if (input.minify !== false) params.minify = "true"; // default minify to keep the banner small
  const body = await call(`/shodan/host/${encodeURIComponent(ip)}`, key, { params, signal: context.signal });
  const out = { ok: true, action: "host", ip, host: compactHost(body) };
  Object.assign(out, await save(context, "host", ip, { ...out, raw: body }));
  return out;
}

async function count(input, context, key) {
  const query = String(input.query || input.q || "").trim();
  if (!query) throw new Error("query is required (Shodan search filter syntax, e.g. 'apache country:DE')");
  const body = await call("/shodan/host/count", key, {
    params: { query, facets: parseFacets(input) },
    signal: context.signal,
  });
  // count costs no query credits — the cheap way to size a query and get facets.
  return { ok: true, action: "count", query, total: body?.total ?? 0, facets: body?.facets || {} };
}

async function search(input, context, key) {
  const query = String(input.query || input.q || "").trim();
  if (!query) throw new Error("query is required (Shodan search filter syntax, e.g. 'apache country:DE port:443')");
  const limit = Math.max(1, Math.min(MAX_SEARCH_RESULTS, Number(input.limit ?? 100) || 100));
  const facets = parseFacets(input);
  const minify = input.minify !== false;
  const warnings = [];
  const matches = [];
  let total = null;
  let facetsOut = null;
  let page = Math.max(1, Number(input.page ?? 1) || 1);
  const startPage = page;
  const maxPages = Math.ceil(limit / SEARCH_PAGE_SIZE);

  // Each page is a query credit. We stop as soon as we have `limit` results, the
  // pages run dry, or Shodan reports no more credits (surfaced as a warning).
  for (let fetched = 0; matches.length < limit && page < startPage + maxPages; page += 1) {
    let body;
    try {
      body = await call("/shodan/host/search", key, {
        params: { query, page, minify: minify ? "true" : undefined, facets: page === startPage ? facets : undefined },
        signal: context.signal,
      });
    } catch (error) {
      if (matches.length === 0) throw error; // first page failed → real error
      warnings.push(`page ${page}: ${error.message} — returning what was collected`);
      break;
    }
    if (total === null) total = body?.total ?? null;
    if (page === startPage && body?.facets) facetsOut = body.facets;
    const list = Array.isArray(body?.matches) ? body.matches : [];
    fetched += list.length;
    for (const entry of list) {
      matches.push({
        ip: entry.ip_str || "",
        port: entry.port,
        transport: entry.transport || "tcp",
        product: entry.product || "",
        version: entry.version || "",
        org: entry.org || "",
        isp: entry.isp || "",
        asn: entry.asn || "",
        hostnames: entry.hostnames || [],
        domains: entry.domains || [],
        os: entry.os || null,
        country: entry.location?.country_name || entry.location?.country_code || "",
        city: entry.location?.city || "",
        tags: entry.tags || [],
        vulns: entry.vulns ? Object.keys(entry.vulns) : [],
        timestamp: entry.timestamp || "",
        banner: typeof entry.data === "string" ? entry.data.slice(0, 400) : "",
      });
      if (matches.length >= limit) break;
    }
    if (list.length < SEARCH_PAGE_SIZE) break; // last page
    if (total !== null && fetched >= total) break;
    await sleep(PACING_MS, context.signal); // respect the 1 req/sec limit
  }

  const result = {
    ok: true,
    action: "search",
    query,
    total,
    count: matches.length,
    pagesFetched: page - startPage,
    nextPage: matches.length >= limit ? page : null,
    facets: facetsOut || undefined,
    summary: {
      uniqueIps: new Set(matches.map((m) => m.ip).filter(Boolean)).size,
      ports: topCount(matches, "port"),
      products: topCount(matches, "product"),
      countries: topCount(matches, "country"),
      orgs: topCount(matches, "org"),
    },
    matches,
    warnings: warnings.length ? warnings : undefined,
    note: "Each search page spends one Shodan query credit. Use action=count first (free) to size a query and read facets.",
  };
  Object.assign(result, await save(context, "search", query, result));
  return result;
}

function topCount(rows, key, n = 10) {
  const counts = new Map();
  for (const row of rows) {
    const value = row[key];
    if (value === "" || value === null || value === undefined) continue;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([value, cnt]) => ({ value, count: cnt }));
}

async function searchFilters(input, context, key) {
  const [filters, tokensInfo] = [
    await call("/shodan/host/search/filters", key, { signal: context.signal }),
    input.query
      ? await call("/shodan/host/search/tokens", key, { params: { query: input.query }, signal: context.signal })
      : null,
  ];
  return { ok: true, action: "filters", filters, parsedQuery: tokensInfo || undefined };
}

async function tokens(input, context, key) {
  const query = String(input.query || input.q || "").trim();
  if (!query) throw new Error("query is required to parse into tokens/filters");
  const body = await call("/shodan/host/search/tokens", key, { params: { query }, signal: context.signal });
  return { ok: true, action: "tokens", query, parsed: body };
}

async function scanSubmit(input, context, key) {
  const ips = (Array.isArray(input.ips) ? input.ips : String(input.ips || input.ip || "").split(/[\s,]+/))
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (!ips.length) throw new Error("ips is required (one or more IPs/CIDR ranges to scan on-demand)");
  // On-demand scan spends scan credits and asks Shodan to crawl these hosts now.
  const body = await call("/shodan/scan", key, {
    method: "POST",
    form: { ips: ips.join(",") },
    signal: context.signal,
  });
  return {
    ok: true,
    action: "scan",
    submitted: ips,
    scanId: body?.id || "",
    creditsLeft: body?.credits_left ?? null,
    count: body?.count ?? ips.length,
    note: "Scan requested — results land in Shodan after crawling. Poll with action=scan_status id=<scanId>.",
  };
}

async function scanStatus(input, context, key) {
  const id = String(input.id || input.scan_id || "").trim();
  if (!id) throw new Error("id is required (a scan id from action=scan)");
  const body = await call(`/shodan/scan/${encodeURIComponent(id)}`, key, { signal: context.signal });
  return { ok: true, action: "scan_status", id, status: body?.status || "", created: body?.created || "", info: body };
}

async function scanList(input, context, key) {
  const body = await call("/shodan/scans", key, { signal: context.signal });
  const matches = Array.isArray(body?.matches) ? body.matches : [];
  return {
    ok: true,
    action: "scans",
    total: body?.total ?? matches.length,
    scans: matches.slice(0, 50).map((s) => ({ id: s.id, status: s.status, created: s.created, size: s.size })),
  };
}

async function queryDirectory(input, context, key) {
  const q = String(input.query || input.q || "").trim();
  const params = { page: input.page || undefined, sort: input.sort || undefined, order: input.order || undefined };
  const endpoint = q ? "/shodan/query/search" : "/shodan/query";
  if (q) params.query = q;
  const body = await call(endpoint, key, { params, signal: context.signal });
  const matches = Array.isArray(body?.matches) ? body.matches : [];
  return {
    ok: true,
    action: "query_directory",
    total: body?.total ?? matches.length,
    queries: matches.slice(0, 50).map((m) => ({
      title: m.title || "",
      query: m.query || "",
      description: m.description || "",
      tags: m.tags || [],
      votes: m.votes ?? 0,
      timestamp: m.timestamp || "",
    })),
  };
}

async function dnsResolve(input, context, key) {
  const hostnames = (Array.isArray(input.hostnames) ? input.hostnames : String(input.hostnames || input.domain || "").split(/[\s,]+/))
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (!hostnames.length) throw new Error("hostnames is required (one or more domains to resolve)");
  const body = await call("/dns/resolve", key, { params: { hostnames: hostnames.join(",") }, signal: context.signal });
  return { ok: true, action: "dns_resolve", resolved: body || {} };
}

async function dnsReverse(input, context, key) {
  const ips = (Array.isArray(input.ips) ? input.ips : String(input.ips || input.ip || "").split(/[\s,]+/))
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (!ips.length) throw new Error("ips is required (one or more IPs for reverse DNS)");
  const body = await call("/dns/reverse", key, { params: { ips: ips.join(",") }, signal: context.signal });
  return { ok: true, action: "dns_reverse", resolved: body || {} };
}

async function dnsDomain(input, context, key) {
  const domain = String(input.domain || input.hostnames || "").trim();
  if (!domain) throw new Error("domain is required (e.g. example.com)");
  const body = await call(`/dns/domain/${encodeURIComponent(domain)}`, key, {
    params: { page: input.page || undefined, type: input.type || undefined },
    signal: context.signal,
  });
  const sub = Array.isArray(body?.subdomains) ? body.subdomains : [];
  const data = Array.isArray(body?.data) ? body.data : [];
  const out = {
    ok: true,
    action: "dns_domain",
    domain,
    tags: body?.tags || [],
    subdomainCount: sub.length,
    subdomains: sub.slice(0, 500),
    records: data.slice(0, 500).map((r) => ({ subdomain: r.subdomain, type: r.type, value: r.value, lastSeen: r.last_seen })),
    more: body?.more ?? false,
  };
  Object.assign(out, await save(context, "dns-domain", domain, { ...out, raw: body }));
  return out;
}

async function accountInfo(input, context, key) {
  const [apiInfo, profile] = [
    await call("/api-info", key, { signal: context.signal }),
    await call("/account/profile", key, { signal: context.signal }).catch(() => null),
  ];
  return {
    ok: true,
    action: "account",
    plan: apiInfo?.plan || "",
    queryCredits: apiInfo?.query_credits ?? null,
    scanCredits: apiInfo?.scan_credits ?? null,
    monitoredIps: apiInfo?.monitored_ips ?? null,
    usageLimits: apiInfo?.usage_limits || {},
    https: apiInfo?.https ?? null,
    unlocked: apiInfo?.unlocked ?? null,
    profile: profile ? { member: profile.member, credits: profile.credits, created: profile.created } : undefined,
  };
}

async function ports(input, context, key) {
  const body = await call("/shodan/ports", key, { signal: context.signal });
  return { ok: true, action: "ports", count: Array.isArray(body) ? body.length : 0, ports: body || [] };
}

async function protocols(input, context, key) {
  const body = await call("/shodan/protocols", key, { signal: context.signal });
  return { ok: true, action: "protocols", count: body ? Object.keys(body).length : 0, protocols: body || {} };
}

async function myip(input, context, key) {
  const body = await call("/tools/myip", key, { signal: context.signal });
  return { ok: true, action: "myip", ip: typeof body === "string" ? body.replace(/^"|"$/g, "") : body };
}

const ACTIONS = {
  host: hostInfo,
  count,
  search,
  filters: searchFilters,
  tokens,
  scan: scanSubmit,
  scan_status: scanStatus,
  scans: scanList,
  query_directory: queryDirectory,
  dns_resolve: dnsResolve,
  dns_reverse: dnsReverse,
  dns_domain: dnsDomain,
  account: accountInfo,
  ports,
  protocols,
  myip,
};

function resolveAction(input) {
  const explicit = String(input.action || "").trim().toLowerCase();
  if (explicit && ACTIONS[explicit]) return explicit;
  // Infer a sensible default from the arguments provided.
  if (input.ip && !input.query) return "host";
  if (input.query || input.q) return "search";
  if (input.ips) return "dns_reverse";
  if (input.hostnames) return "dns_resolve";
  if (input.domain) return "dns_domain";
  return "account";
}

module.exports = {
  name: "shapi",
  description:
    "shapi — the OFFICIAL Shodan REST API (api.shodan.io), KEY-AUTHENTICATED. Needs a Shodan API key " +
    "(Settings → Web search → Shodan, or SHODAN_API_KEY); with no key it returns a clear setup error and never " +
    "pretends to work. This is the full-power counterpart to the keyless `shodan` facet tool — use shapi when a " +
    "key is configured. Actions: host (full banner + open ports/vulns for an IP — free), count (result total + " +
    "facets for a query — free, no credits), search (paginated host search — 1 query credit per 100 results), " +
    "filters/tokens (list search filters / parse a query), dns_resolve, dns_reverse, dns_domain (subdomains + DNS " +
    "records), account (plan, query/scan credits left), ports (ports Shodan crawls), protocols, myip, scan + " +
    "scan_status + scans (on-demand crawl, spends scan credits), query_directory (community saved searches). " +
    "Results of host/search/dns_domain auto-save to <userData>/shapi-results/ (savedPath). Query syntax is Shodan's " +
    "(product:, port:, country:, org:, net:, ssl:, vuln:, http.title:, …). For authorized research only — never for " +
    "exploitation, credential testing or mass targeting.",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: Object.keys(ACTIONS),
        description:
          "What to do (inferred from args if omitted): host | count | search | filters | tokens | " +
          "dns_resolve | dns_reverse | dns_domain | account | ports | protocols | myip | scan | scan_status | scans | query_directory",
      },
      ip: { type: "string", description: "action=host: the IPv4/IPv6 to look up. Also the single-IP alias for dns_reverse/scan." },
      query: { type: "string", description: "Shodan search filter, e.g. 'apache country:DE port:443', 'ssl:\"Uber\"', 'vuln:CVE-2021-44228'. For count/search; also narrows query_directory." },
      q: { type: "string", description: "Alias of query." },
      ips: { type: "string", description: "action=dns_reverse/scan: IPs or CIDR ranges (comma/space-separated string or array)." },
      hostnames: { type: "string", description: "action=dns_resolve: domains to resolve to IPs (comma/space-separated string or array)." },
      domain: { type: "string", description: "action=dns_domain: an apex domain to enumerate subdomains + DNS records for (e.g. example.com)." },
      facets: { type: "string", description: "count/search: comma-separated facets with optional :N size, e.g. 'country:5,port,org:10'." },
      limit: { type: "number", description: "action=search: max results to collect, 1–1000 (default 100). Every 100 costs one query credit." },
      page: { type: "number", description: "Page to start from (search / dns_domain / query_directory). 100 results per page." },
      minify: { type: "boolean", description: "host/search: trim banners (default true). Set false for the full records." },
      history: { type: "boolean", description: "action=host: include historical banners (default false)." },
      id: { type: "string", description: "action=scan_status: a scan id returned by action=scan." },
      sort: { type: "string", description: "action=query_directory: 'votes' or 'timestamp'." },
      order: { type: "string", description: "action=query_directory: 'asc' or 'desc'." },
      type: { type: "string", description: "action=dns_domain: filter DNS record type (A, AAAA, CNAME, MX, …)." },
    },
  },
  async execute(input = {}, context = {}) {
    const key = requireKey(context); // throws the setup error when no key is configured
    const action = resolveAction(input);
    const handler = ACTIONS[action];
    if (!handler) throw new Error(`Unknown shapi action '${action}'. Valid: ${Object.keys(ACTIONS).join(", ")}`);
    return handler(input, context, key);
  },
};
