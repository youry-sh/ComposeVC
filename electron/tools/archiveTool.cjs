const { readHtml } = require("../content/readable.cjs");

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/124.0.0.0 Safari/537.36";
const DEFAULT_TIMEOUT_MS = 25_000;
const MAX_TEXT_CHARS = 30_000;

async function fetchText(url, { timeoutMs = DEFAULT_TIMEOUT_MS, accept = "*/*", retry = 1 } = {}) {
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "user-agent": UA,
          accept,
          "accept-language": "en-US,en;q=0.9",
        },
      });
      const body = await response.text();
      return { ok: response.ok, status: response.status, url: response.url, body };
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const first = await attempt();
    // The archive APIs regularly answer 5xx/timeout/429 under load; one retry is worth it.
    const retryable = first.status >= 500 || first.status === 429;
    if (retryable && retry > 0) {
      await new Promise((resolve) => setTimeout(resolve, first.status === 429 ? 2200 : 900));
      return fetchText(url, { timeoutMs, accept, retry: retry - 1 });
    }
    return first;
  } catch (error) {
    if (retry > 0) {
      await new Promise((resolve) => setTimeout(resolve, 900));
      return fetchText(url, { timeoutMs, accept, retry: retry - 1 });
    }
    throw error;
  }
}

async function fetchJson(url, options) {
  const response = await fetchText(url, { ...options, accept: "application/json,text/plain,*/*" });
  try {
    return { ...response, json: JSON.parse(response.body) };
  } catch {
    return { ...response, json: null };
  }
}

function normalizeTarget(raw) {
  const value = String(raw || "").trim();
  if (!value) throw new Error("'url' is required");
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(value)) return `https://${value}`;
  throw new Error(`Invalid URL: ${value}`);
}

/** Newest first — collinfo.json is already ordered, but never rely on that. */
function sortCollections(list) {
  return [...list].sort((a, b) => String(b.id || "").localeCompare(String(a.id || "")));
}

module.exports = {
  name: "archive",
  description:
    "Find and read what the web used to say, and what crawlers kept. Wayback snapshots + CDX index and the " +
    "Common Crawl index are the fastest route to deleted pages, changed prices/terms, removed documentation and " +
    "primary artifacts that search engines no longer surface. Actions: cdx (list every archived snapshot of a URL), " +
    "wayback (closest snapshot), text (read a snapshot as clean text), commoncrawl (crawled copies, newest index), " +
    "collections (available Common Crawl indexes).",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "cdx | wayback | text | commoncrawl | collections (default: cdx)",
      },
      url: { type: "string", description: "Target URL (scheme optional)" },
      timestamp: {
        type: "string",
        description: "YYYY[MMDDhhmmss] — snapshot to read for action=text, or the preferred moment for wayback",
      },
      from: { type: "string", description: "CDX range start, YYYY[MMDD]" },
      to: { type: "string", description: "CDX range end, YYYY[MMDD]" },
      limit: { type: "number", description: "Max rows/results (default 20, max 200)" },
      collection: { type: "string", description: "Common Crawl collection id, e.g. CC-MAIN-2025-30" },
      max_chars: {
        type: "number",
        description: `action=text: characters of readable text (default 8000, max ${MAX_TEXT_CHARS})`,
      },
    },
    required: [],
  },
  async execute(input = {}) {
    const action = String(input.action || (input.url ? "cdx" : "collections")).toLowerCase();
    const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 200);

    if (action === "collections") {
      const response = await fetchJson("https://index.commoncrawl.org/collinfo.json");
      const list = Array.isArray(response.json) ? response.json : [];
      if (!list.length) {
        return { ok: false, error: "commoncrawl-unavailable", status: response.status, hint: "The index API returned no collections." };
      }
      const collections = sortCollections(list)
        .slice(0, limit)
        .map((item) => ({ id: item.id, name: item.name, cdxApi: item["cdx-api"] || null }));
      return { ok: true, count: collections.length, collections };
    }

    const url = normalizeTarget(input.url);

    if (action === "wayback") {
      const query = new URLSearchParams({ url });
      if (input.timestamp) query.set("timestamp", String(input.timestamp));
      const response = await fetchJson(`https://archive.org/wayback/available?${query.toString()}`);
      const closest = response.json?.archived_snapshots?.closest;
      if (!closest?.url) {
        return {
          ok: false,
          error: "no-snapshot",
          url,
          status: response.status,
          hint: "No Wayback snapshot for this URL. Try action=cdx (other paths/hosts) or action=commoncrawl.",
        };
      }
      return {
        ok: true,
        url,
        snapshotUrl: closest.url,
        timestamp: closest.timestamp || null,
        snapshotStatus: closest.status || null,
        available: closest.available !== false,
      };
    }

    if (action === "cdx") {
      const query = new URLSearchParams({
        url,
        output: "json",
        fl: "timestamp,original,statuscode,mimetype,length,digest",
        limit: String(limit),
        filter: "statuscode:200",
        collapse: "digest",
      });
      if (input.from) query.set("from", String(input.from));
      if (input.to) query.set("to", String(input.to));
      // Newest first: "what does this page say now / what did it just change from".
      if (!input.from && !input.to) query.set("sort", "reverse");
      const response = await fetchJson(`https://web.archive.org/cdx/search/cdx?${query.toString()}`);
      const rows = Array.isArray(response.json) ? response.json : [];
      if (rows.length < 1) {
        return {
          ok: false,
          error: "no-snapshots",
          url,
          status: response.status,
          hint: "Nothing archived for that exact URL — try the bare host, or www/without-www variants.",
        };
      }
      const header = rows[0];
      const records = rows.slice(1).map((row) => {
        const record = {};
        header.forEach((key, index) => {
          record[key] = row[index];
        });
        return record;
      });
      const snapshots = records
        .filter((record) => /^20\d{12}$/.test(String(record.timestamp || "")))
        .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
        .slice(0, limit)
        .map((record) => ({
          timestamp: record.timestamp,
          date: `${String(record.timestamp).slice(0, 4)}-${String(record.timestamp).slice(4, 6)}-${String(record.timestamp).slice(6, 8)}`,
          original: record.original,
          status: Number(record.statuscode) || null,
          mime: record.mimetype || null,
          bytes: Number(record.length) || null,
          snapshotUrl: `https://web.archive.org/web/${record.timestamp}id_/${record.original}`,
        }));
      return {
        ok: true,
        url,
        count: snapshots.length,
        first: snapshots[snapshots.length - 1]?.date || null,
        last: snapshots[0]?.date || null,
        snapshots,
        note: "Snapshots are dated primary artifacts: cite the snapshot URL and its date, not the live page.",
      };
    }

    if (action === "commoncrawl") {
      let collection = String(input.collection || "").trim();
      if (!collection) {
        const info = await fetchJson("https://index.commoncrawl.org/collinfo.json");
        const list = Array.isArray(info.json) ? info.json : [];
        collection = sortCollections(list)[0]?.id || "";
      }
      if (!collection) {
        return { ok: false, error: "commoncrawl-unavailable", hint: "Could not resolve a Common Crawl collection id." };
      }
      const query = new URLSearchParams({ url, output: "json", limit: String(limit) });
      const response = await fetchText(
        `https://index.commoncrawl.org/${encodeURIComponent(collection)}-index?${query.toString()}`,
        { accept: "application/json,text/plain,*/*" }
      );
      const records = String(response.body || "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .slice(0, limit)
        .map((record) => ({
          url: record.url,
          status: Number(record.status) || null,
          mime: record.mime || null,
          timestamp: record.timestamp || null,
          filename: record.filename || null,
          offset: record.offset ?? null,
          length: record.length ?? null,
        }));
      if (response.status >= 500 || /<html/i.test(String(response.body || "").slice(0, 200))) {
        return {
          ok: false,
          error: "commoncrawl-unavailable",
          status: response.status,
          collection,
          hint: "The Common Crawl index is timing out or erroring right now — retry later, or use `archive` action=cdx (Wayback) for the same question.",
        };
      }
      return {
        ok: records.length > 0,
        collection,
        url,
        count: records.length,
        status: response.status,
        records,
        note: records.length
          ? "Common Crawl proves a page was published at that moment. To read it, request the WARC range from the record's filename/offset/length."
          : "No Common Crawl record for this URL in that collection.",
      };
    }

    if (action === "text") {
      let timestamp = String(input.timestamp || "").trim();
      if (!timestamp) {
        // Resolve the closest snapshot first instead of guessing a magic timestamp.
        try {
          const lookup = await fetchJson(
            `https://archive.org/wayback/available?${new URLSearchParams({ url }).toString()}`
          );
          timestamp = String(lookup.json?.archived_snapshots?.closest?.timestamp || "");
        } catch {
          timestamp = "";
        }
      }
      const snapshotUrl = timestamp
        ? `https://web.archive.org/web/${timestamp}id_/${url}`
        : `https://web.archive.org/web/${url}`;
      const response = await fetchText(snapshotUrl, { accept: "text/html,application/xhtml+xml,*/*" });
      if (!response.ok) {
        const hint =
          response.status === 429
            ? "web.archive.org is rate-limiting this machine — wait ~1 minute and retry, or read a different target."
            : response.status === 404
              ? "No snapshot at that timestamp. Run action=cdx and pick an existing one."
              : "Run action=cdx first and pass an exact timestamp.";
        return {
          ok: false,
          error: response.status === 429 ? "rate-limited" : "snapshot-unavailable",
          status: response.status,
          snapshotUrl,
          hint,
        };
      }
      const maxChars = Math.min(Math.max(Number(input.max_chars) || 8000, 500), MAX_TEXT_CHARS);
      const readable = readHtml(response.body, response.url, { links: false });
      return {
        ok: true,
        url,
        snapshotUrl,
        resolvedUrl: response.url,
        title: readable.title,
        charLength: readable.text.length,
        text:
          readable.text.length > maxChars
            ? `${readable.text.slice(0, maxChars)}\n… [truncated]`
            : readable.text,
        note: "This is an archived copy: quote it with the snapshot URL and its date.",
      };
    }

    throw new Error(`Unknown archive action: ${action}. Use cdx | wayback | text | commoncrawl | collections.`);
  },
};
