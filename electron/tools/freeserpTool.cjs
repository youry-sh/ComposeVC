// freeserp.ai — keyless search API with two own indexes:
//   index=web   (FreeSerp Global) 3.1B+ crawled pages: url, title, snippet, language, dates, site card
//   index=sites (FreeSerp Main)   20M+ homepage profiles: LLM summary, DR, AI niche, tech stack, live date
//   index=multi                   both in one list, one result per domain (source_index labels each)
// No key, no hard rate limit (be reasonable); responses are edge-cached ~30s.
const API = "https://freeserp.ai/api.php";
const REQUEST_TIMEOUT_MS = 30000;
const AGENT = "ComposeVC/1.0";
const SNIPPET_CHARS = 400;
const SUMMARY_CHARS = 400;

const INDEX_ALIASES = { web: "web", global: "web", sites: "sites", main: "sites", multi: "multi", all: "multi" };

// Passed through as-is when present; anything else the API ignores anyway.
const PASS_PARAMS = [
  "q",
  "lang",
  "published_from",
  "published_to",
  "ranking",
  "sort",
  "order",
  "ai_categories",
  "category",
  "ai_source",
  "tld",
  "webserver",
  "http_status",
  "from_date",
  "to_date",
  "dr_min",
  "dr_max",
  "content_max",
];
const FLAG_PARAMS = ["fresh", "ai", "ai_startups", "all", "content"];

function clip(text, max) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function buildParams(input) {
  const params = new URLSearchParams();
  const index = INDEX_ALIASES[String(input.index || "").toLowerCase()] || "web";
  params.set("index", index);
  const q = String(input.q ?? input.query ?? "").trim();
  if (q) params.set("q", q);
  for (const key of PASS_PARAMS) {
    if (key === "q") continue;
    const value = input[key];
    if (value === undefined || value === null || String(value).trim() === "") continue;
    params.set(key, String(value).trim());
  }
  for (const key of FLAG_PARAMS) {
    if (input[key] === true || input[key] === 1 || input[key] === "1") params.set(key, "1");
  }
  const maxSize = 100;
  const size = Math.max(1, Math.min(maxSize, Math.round(Number(input.size) || (index === "web" ? 10 : 20))));
  params.set("size", String(size));
  const from = Math.max(0, Math.round(Number(input.from) || 0));
  if (from) params.set("from", String(from));
  params.set("agent", AGENT);
  return { params, index, q };
}

/** Keep what an agent reads; drop raw sizes, scores and the advertising block. */
function compactHit(hit) {
  if (!hit || typeof hit !== "object") return hit;
  const out = {};
  if (hit.source_index) out.source_index = hit.source_index;
  out.url = hit.url || (hit.domain ? `https://${hit.domain}` : "");
  out.domain = hit.domain || "";
  out.title = clip(hit.title, 200);
  if (hit.snippet) out.snippet = clip(hit.snippet, SNIPPET_CHARS);
  if (hit.ai_summary) out.summary = clip(hit.ai_summary, SUMMARY_CHARS);
  if (hit.language) out.language = hit.language;
  if (hit.published_at) out.published_at = hit.published_at;
  if (hit.crawled_at) out.crawled_at = hit.crawled_at;
  if (hit.dr != null) out.dr = hit.dr;
  if (hit.category) out.category = hit.category;
  if (Array.isArray(hit.ai_categories) && hit.ai_categories.length) out.ai_categories = hit.ai_categories;
  if (hit.ai_source) out.ai_source = hit.ai_source;
  if (hit.went_live) out.went_live = hit.went_live;
  if (hit.http_status != null) out.http_status = hit.http_status;
  if (hit.real_site != null) out.real_site = hit.real_site;
  if (hit.content) out.content = hit.content;
  if (hit.site && typeof hit.site === "object") {
    out.site = {
      dr: hit.site.dr ?? null,
      category: hit.site.category ?? null,
      went_live: hit.site.went_live ?? null,
      summary: clip(hit.site.summary, 200),
    };
  }
  return out;
}

async function getJson(url, signal) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": AGENT, "X-Agent": AGENT },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

module.exports = {
  name: "freeserp",
  description:
    "FreeSerp (freeserp.ai) — free keyless search API with its OWN indexes, results come pre-cleaned (no HTML). " +
    "index=web (default here, FreeSerp Global): 3.1B+ pages — facts, how-to, comparisons, grounding; params q (required), " +
    "lang (en, ru, de…), fresh=true, published_from/published_to (YYYY-MM-DD), size ≤ 100, from+size ≤ 100. " +
    "index=sites (FreeSerp Main): 20M+ site profiles (homepage) with LLM summary, Domain Rating, AI niche, tech stack, " +
    "live date — discovering new sites/AI startups, competitors, exact domain lookup (q=domain.ai all=true size=1); " +
    "q optional, filters ai_startups, ai, ai_categories, category, ai_source, tld, dr_min/dr_max, from_date/to_date, " +
    "sort (relevance|dr|went_live|first_seen…) + order, content=true for full page text. index=multi: both in one list, " +
    "one result per domain, each with source_index (web|sites). action=help returns the live usage guide, " +
    "action=stats the index statistics. If the result has engine_fallback=true the web engine was down and the hits " +
    "came from the sites index — say so and fall back to web_search instead of treating them as page results.",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["search", "help", "stats"], description: "search (default) | help | stats" },
      index: {
        type: "string",
        enum: ["web", "sites", "multi"],
        description: "web = any page (default) · sites = site profiles · multi = both, one per domain",
      },
      q: { type: "string", description: "Query. Required for web/multi; optional for sites (omit to browse by filters)." },
      lang: { type: "string", description: "web/multi: language filter, ISO code (en, ru, de, fr, es, ja, zh…)" },
      fresh: { type: "boolean", description: "web/multi: rank fresher pages higher" },
      published_from: { type: "string", description: "web/multi: publication date from, YYYY-MM-DD" },
      published_to: { type: "string", description: "web/multi: publication date to, YYYY-MM-DD" },
      ranking: {
        type: "string",
        enum: ["bm25_trust", "bm25", "bm25_rank", "bm25_fresh"],
        description: "web only, advanced ranking mode",
      },
      sort: {
        type: "string",
        description: "sites: relevance | domain | dr | went_live | first_seen | tld | http_status | content_length …; web: relevance | fresh",
      },
      order: { type: "string", enum: ["asc", "desc"], description: "sites: sort direction" },
      ai_startups: { type: "boolean", description: "sites: only genuine AI-product niches (recommended for AI startup discovery)" },
      ai: { type: "boolean", description: "sites: only AI-built sites (ai_source in ai_likely/lovable/base44/v0/bolt)" },
      ai_categories: { type: "string", description: "sites: AI sub-niche, e.g. \"AI Agents & Autonomous\", \"Image Generation\"" },
      category: { type: "string", description: "sites: ai | betting/casino" },
      ai_source: { type: "string", description: "sites: builder/stack — shopify, nextjs, wordpress, lovable, v0, bolt…" },
      tld: { type: "string", description: "sites: top-level domain, e.g. ai, io" },
      dr_min: { type: "number", description: "sites: minimum Domain Rating 0–100" },
      dr_max: { type: "number", description: "sites: maximum Domain Rating 0–100" },
      from_date: { type: "string", description: "sites: went_live from, YYYY-MM-DD" },
      to_date: { type: "string", description: "sites: went_live to, YYYY-MM-DD" },
      all: { type: "boolean", description: "sites: include parked/empty domains (use for exact domain lookups)" },
      content: { type: "boolean", description: "sites: also return the full extracted page text" },
      content_max: { type: "number", description: "sites: cap returned page text to N characters" },
      size: { type: "number", description: "Results per page, 1–100 (default web 10, sites/multi 20)" },
      from: { type: "number", description: "Paging offset (web: from+size ≤ 100; multi ≤ 200; sites ≤ 10000)" },
    },
  },

  async execute(input = {}, context = {}) {
    const action = String(input.action || "search").toLowerCase();
    if (action === "help" || action === "stats") {
      const res = await getJson(`${API}?${action}=1&agent=${encodeURIComponent(AGENT)}`, context.signal);
      if (res.status >= 400 || !res.body) throw new Error(`FreeSerp ${action} failed: HTTP ${res.status}`);
      const { related_apis: _ads, ...body } = res.body;
      return body;
    }

    const { params, index, q } = buildParams(input);
    if ((index === "web" || index === "multi") && !q) {
      throw new Error(`FreeSerp index=${index} needs q — use index=sites to browse by filters without a query.`);
    }
    const url = `${API}?${params}`;
    const res = await getJson(url, context.signal);
    const body = res.body;
    if (res.status >= 400 || !body || body.ok === false) {
      const detail = body ? [body.error, body.detail].filter(Boolean).join(": ") : "";
      throw new Error(`FreeSerp search failed: HTTP ${res.status}${detail ? ` — ${detail}` : ""}`);
    }

    const results = Array.isArray(body.results) ? body.results.map(compactHit) : [];
    const result = {
      ok: true,
      index: body.index || index,
      requested_index: body.requested_index || index,
      query: body.query ?? q,
      total: body.total ?? null,
      ...(body.totals ? { totals: body.totals } : {}),
      count: results.length,
      from: body.from ?? 0,
      filters: body.filters || {},
      results,
      url: url.replace(/&agent=[^&]*/, ""),
    };
    if (body.engine_fallback) {
      result.engine_fallback = true;
      result.note =
        "FreeSerp Global (web) was unavailable — these hits are site profiles from FreeSerp Main, not page results. " +
        "Use web_search for page-level answers or retry freeserp later.";
    }
    if (index === "web") {
      result.caveat = "`total` is the de-duplicated top-100 candidate pool, not an exhaustive count.";
    }
    return result;
  },
};
