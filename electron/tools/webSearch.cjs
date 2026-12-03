const cheerio = require("cheerio");
const { spawn } = require("child_process");
const { execFile } = require("child_process");
const os = require("os");
const path = require("path");
const webSearchConfig = require("../storage/webSearchConfig.cjs");

// `impers` (Node binding for curl-impersonate, same lineage as Python's curl_cffi) is
// ESM-only, so it must be loaded via dynamic import from this CommonJS file. The import
// is cached — the underlying native curl-impersonate library is downloaded/loaded once
// per process, not once per search.
let impersPromise = null;
function loadImpers() {
  if (!impersPromise) impersPromise = import("impers");
  return impersPromise;
}

// Agent-Reach web search backend: Exa semantic search served through the free public
// Exa MCP endpoint (https://mcp.exa.ai/mcp) via mcporter (no API key needed).
// mcporter is a Node CLI — we spawn its dist/cli.js directly with `node` to avoid
// shell quoting issues on Windows and keep argument passing exact.
let mcporterCliPromise = null;
function resolveMcporterCli() {
  if (mcporterCliPromise) return mcporterCliPromise;
  mcporterCliPromise = (async () => {
    const candidates = [];
    const npmRoot = process.env.APPDATA
      ? path.join(process.env.APPDATA, "npm", "node_modules", "mcporter", "dist", "cli.js")
      : null;
    if (npmRoot) candidates.push(npmRoot);
    candidates.push(path.join(os.homedir(), ".npm-global", "lib", "node_modules", "mcporter", "dist", "cli.js"));
    candidates.push("/usr/local/lib/node_modules/mcporter/dist/cli.js");
    candidates.push("/usr/lib/node_modules/mcporter/dist/cli.js");
    for (const candidate of candidates) {
      try {
        await import("fs").then((fs) => fs.promises.access(candidate));
        return candidate;
      } catch {
        // try next candidate
      }
    }
    try {
      const { stdout } = await new Promise((resolve, reject) => {
        execFile("npm", ["root", "-g"], { timeout: 10000, windowsHide: true }, (err, so) =>
          err ? reject(err) : resolve({ stdout: so })
        );
      });
      const root = stdout.trim();
      if (root) {
        const candidate = path.join(root, "mcporter", "dist", "cli.js");
        await import("fs").then((fs) => fs.promises.access(candidate));
        return candidate;
      }
    } catch {
      // npm lookup failed — Exa backend simply unavailable
    }
    return null;
  })();
  return mcporterCliPromise;
}

// Exa MCP returns a single text block shaped like:
//   Title: ...\nURL: ...\nPublished: ...\nAuthor: ...\nHighlights:\n...\n\nTitle: ...
// Split on "Title: " boundaries and normalize to the same { title, url, snippet } shape.
function parseExaText(text) {
  const results = [];
  let current = null;
  for (const rawLine of String(text).split("\n")) {
    const line = rawLine.trimEnd();
    if (line.startsWith("Title: ")) {
      if (current && current.url) results.push(current);
      current = { title: line.slice(7).trim(), url: null, published: null, author: null, highlights: [] };
    } else if (current) {
      if (line.startsWith("URL: ")) current.url = line.slice(5).trim();
      else if (line.startsWith("Published: ")) current.published = line.slice(11).trim();
      else if (line.startsWith("Author: ")) current.author = line.slice(8).trim();
      else if (line.startsWith("Highlights:")) current.inHighlights = true;
      else if (current.inHighlights && line.trim()) current.highlights.push(line.trim());
    }
  }
  if (current && current.url) results.push(current);
  return results.map((r) => ({
    title: r.title,
    url: r.url,
    snippet:
      r.highlights.slice(0, 6).join(" ").slice(0, 500) ||
      (r.published ? `Published: ${r.published}` : ""),
  }));
}

async function searchExa(query, maxResults) {
  const cli = await resolveMcporterCli();
  if (!cli) return [];
  const result = await new Promise((resolve, reject) => {
    const cp = spawn(
      process.execPath,
      [cli, "call", "exa.web_search_exa", `query=${query}`, `numResults=${maxResults}`, "--output", "json"],
      { timeout: 60000, windowsHide: true }
    );
    let out = "";
    cp.stdout.on("data", (d) => (out += d));
    cp.stderr.on("data", (d) => (out += d));
    cp.on("error", reject);
    cp.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`mcporter exit ${code}`))));
  });
  const start = result.indexOf("{");
  if (start < 0) return [];
  let parsed;
  try {
    parsed = JSON.parse(result.slice(start));
  } catch {
    return [];
  }
  const text = parsed.content && parsed.content[0] && parsed.content[0].text ? parsed.content[0].text : "";
  return parseExaText(text);
}

const DEFAULT_MAX_RESULTS = 8;
const MAX_MAX_RESULTS = 15;
const REQUEST_TIMEOUT_SECONDS = 15;
const JINA_TIMEOUT_MS = 30000;
const PARALLEL_TIMEOUT_MS = 45000;
const SNIPPET_MAX_CHARS = 500;

const ENGINES = ["auto", "parallel", "jina", "duckduckgo", "bing", "exa"];

function decodeDuckDuckGoUrl(href) {
  if (!href) return null;
  try {
    const url = new URL(href, "https://duckduckgo.com");
    const target = url.searchParams.get("uddg");
    return target ? decodeURIComponent(target) : href;
  } catch {
    return href;
  }
}

function absoluteUrl(href, base) {
  if (!href) return null;
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

// Bing wraps result links as bing.com/ck/a?...&u=a1<base64url(target)>; unwrap to the real page.
function decodeBingUrl(href) {
  const url = absoluteUrl(href, "https://www.bing.com");
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const wrapped = parsed.searchParams.get("u");
    if (parsed.hostname.endsWith("bing.com") && wrapped && wrapped.startsWith("a1")) {
      const target = Buffer.from(wrapped.slice(2), "base64url").toString("utf8");
      if (/^https?:\/\//i.test(target)) return target;
    }
  } catch {
    // keep the wrapped link
  }
  return url;
}

function clip(text, max = SNIPPET_MAX_CHARS) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

/** fetch() with a hard timeout; rejects with a readable message on timeout. */
async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(`timeout after ${Math.round(timeoutMs / 1000)}s`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function parseDuckDuckGoHtml(html, maxResults) {
  const $ = cheerio.load(html);
  const results = [];
  $(".result").each((_, el) => {
    if (results.length >= maxResults) return;
    // Sponsored rows link through DuckDuckGo's ad redirector, not to the real page.
    if ($(el).hasClass("result--ad")) return;
    const link = $(el).find(".result__a").first();
    const title = link.text().trim();
    const url = decodeDuckDuckGoUrl(link.attr("href"));
    const snippet = $(el).find(".result__snippet").text().trim();
    if (title && url && /^https?:\/\//i.test(url)) results.push({ title, url, snippet: clip(snippet) });
  });
  return results;
}

async function searchDuckDuckGo(impers, query, maxResults) {
  const response = await impers.get("https://html.duckduckgo.com/html/", {
    impersonate: "chrome",
    params: { q: query },
    timeout: REQUEST_TIMEOUT_SECONDS,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseDuckDuckGoHtml(response.text, maxResults);
}

async function searchBing(impers, query, maxResults) {
  const response = await impers.get("https://www.bing.com/search", {
    impersonate: "chrome",
    params: { q: query },
    timeout: REQUEST_TIMEOUT_SECONDS,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const $ = cheerio.load(response.text);
  const results = [];

  $("li.b_algo").each((_, el) => {
    if (results.length >= maxResults) return;
    const link = $(el).find("h2 a").first();
    const title = link.text().trim();
    const url = decodeBingUrl(link.attr("href"));
    const snippet = $(el).find(".b_caption p").first().text().trim();
    if (title && url) results.push({ title, url, snippet: clip(snippet) });
  });

  return results;
}

// Jina Search API (s.jina.ai) — needs a key (401 without one). Returns
// { data: [{ title, url, description, content }] }; `no-content` skips reading
// every hit, which keeps it fast and cheap.
async function searchJinaApi(apiKey, query, maxResults) {
  const response = await fetchWithTimeout(
    `https://s.jina.ai/?q=${encodeURIComponent(query)}`,
    {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        "X-Respond-With": "no-content",
      },
    },
    JINA_TIMEOUT_MS
  );
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}${body?.message ? `: ${body.message}` : ""}`);
  }
  const list = Array.isArray(body?.data) ? body.data : [];
  return list
    .filter((item) => item && typeof item.url === "string" && /^https?:\/\//i.test(item.url))
    .slice(0, maxResults)
    .map((item) => ({
      title: String(item.title || item.url).trim(),
      url: item.url,
      snippet: clip(item.description || item.content || ""),
    }));
}

// Keyless Jina route: r.jina.ai fetches DuckDuckGo's HTML endpoint from Jina's own
// servers and hands the raw HTML back. Local IP blocks / captchas / TLS issues on
// the user's network don't matter, so this is the always-available fallback.
async function searchJinaProxy(apiKey, query, maxResults) {
  const target = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const headers = { "X-Respond-With": "html" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const response = await fetchWithTimeout(`https://r.jina.ai/${target}`, { headers }, JINA_TIMEOUT_MS);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseDuckDuckGoHtml(await response.text(), maxResults);
}

async function searchJina(cfg, query, maxResults) {
  if (cfg.jina_api_key) {
    try {
      const results = await searchJinaApi(cfg.jina_api_key, query, maxResults);
      if (results.length) return { engine: "jina", results };
    } catch {
      // key rejected / quota / outage — the keyless proxy route still works
    }
  }
  return { engine: "jina-proxy", results: await searchJinaProxy(cfg.jina_api_key, query, maxResults) };
}

// Parallel Search API — POST /v1/search with x-api-key. Results come back as
// { results: [{ url, title, publish_date, excerpts: [markdown] }] }.
async function searchParallel(cfg, query, maxResults, objective) {
  const response = await fetchWithTimeout(
    "https://api.parallel.ai/v1/search",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": cfg.parallel_api_key },
      body: JSON.stringify({
        objective: objective || query,
        search_queries: [query],
        mode: cfg.parallel_mode || "fast",
        advanced_settings: { max_results: maxResults },
      }),
    },
    PARALLEL_TIMEOUT_MS
  );
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body?.error?.message || body?.message || body?.detail;
    throw new Error(`HTTP ${response.status}${detail ? `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  }
  const list = Array.isArray(body?.results) ? body.results : [];
  return list.slice(0, maxResults).map((item) => ({
    title: String(item.title || item.url).trim(),
    url: item.url,
    snippet: clip(
      `${item.publish_date ? `[${item.publish_date}] ` : ""}${(Array.isArray(item.excerpts) ? item.excerpts : []).join(" ")}`,
      800
    ),
  }));
}

function dedupe(results) {
  const seen = new Set();
  return results.filter((item) => {
    const key = String(item.url).replace(/#.*$/, "").replace(/\/+$/, "");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Ordered list of [name, run] steps for the requested engine. */
function buildChain(engine, cfg, query, maxResults, objective) {
  const parallelReady = Boolean(cfg.parallel_api_key);
  const steps = {
    parallel: async () => {
      if (!parallelReady) throw new Error("no Parallel API key — add it in Settings → Web search");
      return { engine: "parallel", results: await searchParallel(cfg, query, maxResults, objective) };
    },
    jina: () => searchJina(cfg, query, maxResults),
    duckduckgo: async () => ({ engine: "duckduckgo", results: await searchDuckDuckGo(await loadImpers(), query, maxResults) }),
    bing: async () => ({ engine: "bing", results: await searchBing(await loadImpers(), query, maxResults) }),
    exa: async () => ({ engine: "exa-agent-reach", results: await searchExa(query, maxResults) }),
  };
  if (engine !== "auto") return [[engine, steps[engine]]];
  const order = [];
  // The lever: Parallel leads only when the user switched it on and added a key.
  if (cfg.parallel_enabled && parallelReady) order.push("parallel");
  order.push("jina", "duckduckgo", "bing", "exa");
  return order.map((name) => [name, steps[name]]);
}

module.exports = {
  name: "web_search",
  description:
    "Search the web and return a clean list of results (title, url, snippet). Never crashes on a single engine " +
    "failure — engines are tried in order until one returns results: Parallel AI (only when enabled in " +
    "Settings → Web search), Jina (s.jina.ai with key, otherwise keyless DuckDuckGo via r.jina.ai — always " +
    "available), DuckDuckGo, Bing, Exa semantic search. The result reports `engine` and, when something " +
    "failed, `attempts`. Write your own short query (3–8 words, key terms, add year/version for recent " +
    "topics) — never paste the user's whole message. Run several focused searches for breadth, then " +
    "'web_fetch' the best URLs to read them before relying on a claim.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search query (write your own — keep it short and specific)" },
      max_results: { type: "number", description: `Max results to return (default ${DEFAULT_MAX_RESULTS}, capped at ${MAX_MAX_RESULTS})` },
      engine: {
        type: "string",
        enum: ENGINES,
        description:
          "Default 'auto' (full fallback chain). Force one engine only to retry or compare: 'jina', " +
          "'parallel' (needs key), 'duckduckgo', 'bing', 'exa' (semantic).",
      },
      objective: {
        type: "string",
        description: "Optional natural-language goal of the search (used by Parallel to rank excerpts).",
      },
    },
    required: ["query"],
  },
  async execute(input, context = {}) {
    const query = (input?.query || "").trim();
    if (!query) {
      throw new Error("'query' is required");
    }
    const maxResults = Math.min(Math.max(Number(input.max_results) || DEFAULT_MAX_RESULTS, 1), MAX_MAX_RESULTS);
    const engine = ENGINES.includes(input?.engine) ? input.engine : "auto";
    const objective = typeof input?.objective === "string" ? input.objective.trim() : "";
    const cfg = webSearchConfig.effectiveConfig(context?.userDataPath);

    const attempts = [];
    for (const [name, run] of buildChain(engine, cfg, query, maxResults, objective)) {
      try {
        const out = await run();
        const results = dedupe(out.results || []);
        attempts.push({ engine: out.engine || name, ok: true, count: results.length });
        if (results.length) {
          const response = { query, engine: out.engine || name, resultCount: results.length, results };
          if (attempts.length > 1) response.attempts = attempts;
          return response;
        }
      } catch (error) {
        attempts.push({ engine: name, ok: false, error: clip(errorText(error), 200) });
      }
    }

    return {
      query,
      engine: "none",
      resultCount: 0,
      results: [],
      attempts,
      hint:
        "No results from any engine. Rephrase with fewer/different keywords, try English, or " +
        "web_fetch a likely URL directly (official docs, GitHub).",
    };
  },
  searchExa,
};
