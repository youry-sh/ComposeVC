const cheerio = require("cheerio");
const webSearchConfig = require("../storage/webSearchConfig.cjs");

// Same lazily-cached ESM import as webSearch.cjs — see that file for why.
let impersPromise = null;
function loadImpers() {
  if (!impersPromise) impersPromise = import("impers");
  return impersPromise;
}

const DEFAULT_MAX_CHARS = 6000;
const MAX_MAX_CHARS = 20000;
const REQUEST_TIMEOUT_SECONDS = 15;
const JINA_TIMEOUT_MS = 45000;
// Below this much extracted text the page is almost certainly a JS shell / bot wall.
const THIN_TEXT_CHARS = 300;

// Tags that are never part of the readable content — nav/header/footer/ads/scripts/etc.
const JUNK_SELECTOR =
  "script, style, noscript, svg, form, iframe, nav, header, footer, aside, " +
  "[role='navigation'], [role='banner'], [role='contentinfo'], [aria-hidden='true']";

function extractCleanText($) {
  $(JUNK_SELECTOR).remove();

  // Prefer the actual content container when the page marks one, since that skips
  // sidebars/menus that aren't caught by the generic junk selector above.
  const main = $("main, article, [role='main']").first();
  const root = main.length ? main : $("body");

  return root
    .text()
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]*\n[ \t]*(\n[ \t]*)+/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

// Jina Reader (r.jina.ai) renders the page in a real browser on Jina's side and returns
// clean markdown — works for JS-heavy sites, PDFs and pages that block us directly.
// Keyless at 20 RPM; a key from Settings → Web search raises the limit.
async function fetchViaJina(url, apiKey) {
  const headers = { Accept: "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), JINA_TIMEOUT_MS);
  try {
    const response = await fetch(`https://r.jina.ai/${url}`, { headers, signal: controller.signal });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.data) {
      throw new Error(`Jina Reader HTTP ${response.status}${body?.message ? `: ${body.message}` : ""}`);
    }
    return { title: String(body.data.title || "").trim(), text: String(body.data.content || "").trim() };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Jina Reader timed out");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function shape(url, title, fullText, maxChars, via) {
  const truncated = fullText.length > maxChars;
  const text = truncated ? `${fullText.slice(0, maxChars)}\n... (truncated)` : fullText;
  return { url, title, text, truncated, length: fullText.length, via };
}

module.exports = {
  name: "web_fetch",
  description:
    "Fetch a web page by URL and return its clean, readable text content — navigation, headers, footers, " +
    "scripts and other page chrome are stripped out, leaving just the article/main content. Use this after " +
    "'web_search' to actually read a promising result, or whenever you already have a specific URL to check " +
    "(e.g. documentation, an issue tracker link). If the direct fetch is blocked, fails, returns a PDF or " +
    "a JS-only page with almost no text, it automatically retries through Jina Reader (r.jina.ai) — " +
    "the result's `via` says which path was used (direct | jina).",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Full URL to fetch, e.g. 'https://example.com/docs/page'" },
      max_chars: { type: "number", description: `Max characters of text to return (default ${DEFAULT_MAX_CHARS}, capped at ${MAX_MAX_CHARS})` },
    },
    required: ["url"],
  },
  async execute(input, context = {}) {
    const url = (input?.url || "").trim();
    if (!url) {
      throw new Error("'url' is required");
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error(`Invalid URL: ${url}`);
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error(`Unsupported URL protocol: ${parsedUrl.protocol}`);
    }

    const maxChars = Math.min(Math.max(Number(input.max_chars) || DEFAULT_MAX_CHARS, 500), MAX_MAX_CHARS);
    const jinaKey = webSearchConfig.effectiveConfig(context?.userDataPath).jina_api_key;

    // Localhost / LAN pages are unreachable from Jina's servers — direct only.
    const isLocal = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i.test(parsedUrl.hostname);

    let directError = null;
    let direct = null;
    try {
      const impers = await loadImpers();
      const response = await impers.get(url, { impersonate: "chrome", timeout: REQUEST_TIMEOUT_SECONDS });
      if (!response.ok) {
        directError = `status ${response.status}`;
      } else {
        const contentType = response.headers?.get?.("content-type") || "";
        if (contentType && !contentType.includes("html") && !contentType.includes("text")) {
          directError = `unsupported content type ${contentType}`;
        } else {
          const $ = cheerio.load(response.text);
          const title = $("title").first().text().trim();
          direct = { title, text: extractCleanText($) };
          if (direct.text.length < THIN_TEXT_CHARS) directError = "page returned almost no text (JS-rendered?)";
        }
      }
    } catch (error) {
      directError = error instanceof Error ? error.message : String(error);
    }

    if (!directError && direct) return shape(url, direct.title, direct.text, maxChars, "direct");

    if (!isLocal) {
      try {
        const viaJina = await fetchViaJina(url, jinaKey);
        if (viaJina.text && viaJina.text.length >= (direct?.text.length || 0)) {
          return shape(url, viaJina.title || direct?.title || "", viaJina.text, maxChars, "jina");
        }
      } catch (error) {
        directError = `${directError}; ${error instanceof Error ? error.message : String(error)}`;
      }
    }

    // Thin direct text is still better than nothing.
    if (direct && direct.text) return shape(url, direct.title, direct.text, maxChars, "direct");
    throw new Error(`Failed to fetch ${url}: ${directError}`);
  },
};
