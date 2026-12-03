const tor = require("../tor/client.cjs");

const DEFAULT_MAX_CHARS = 8000;
const MAX_MAX_CHARS = 30_000;
const DEFAULT_RESULTS = 10;

function summarizeStatus(status) {
  return {
    ok: Boolean(status.available),
    available: Boolean(status.available),
    proxy: status.available ? `socks5h://${status.host}:${status.port}` : null,
    port: status.port ?? null,
    exitIp: status.exitIp ?? null,
    isTor: status.isTor ?? null,
    torBinary: status.binary || null,
    error: status.error || null,
    hint: status.hint || null,
  };
}

module.exports = {
  name: "tor",
  description:
    "Research the Tor network through a local SOCKS5 proxy: search onion indexes (Torch — crawler index; OnionLand — curated, " +
    "redirect targets resolved) or DuckDuckGo's onion front-end (the clearnet index, reached through Tor), and fetch " +
    ".onion / censored pages as readable text. Use it when a claim only exists on an onion service, when a site is blocked, " +
    "or when you need independent mirrors and provenance. Onion fetches try http:// first (SecureDrop-style services listen " +
    "on :80) and fall back to https. Ahmia is JavaScript-only and is reported as engine-unavailable, never as an empty result. " +
    "Wiki-edit pages, directory farms and duplicate onion hosts are dropped from results; abuse and illegal-goods rows are " +
    "filtered and counted. " +
    "Actions: status (proxy reachable? exit IP), start (launch a local tor daemon if the binary is installed), " +
    "search (query an index), fetch (url → title, text, links).",
  isReadOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "status | start | search | fetch. Defaults to search when `query` is given, else fetch, else status.",
      },
      query: { type: "string", description: "Search terms for an onion index (short and specific)" },
      url: { type: "string", description: "http(s) URL — clearnet or .onion — to fetch through Tor" },
      engine: { type: "string", description: "Index: auto (default: torch → onionland → ddg) | torch (onion index) | onionland (curated onion index, redirects resolved) | ddg (clearnet index over Tor) | ahmia (JS-only, reports engine-unavailable)" },
      max_results: { type: "number", description: `Search results to return (default ${DEFAULT_RESULTS}, max 25)` },
      max_chars: {
        type: "number",
        description: `Text characters returned by fetch (default ${DEFAULT_MAX_CHARS}, max ${MAX_MAX_CHARS})`,
      },
      timeout_ms: { type: "number", description: "Request timeout in ms (default 40000, max 90000; onion circuits are slow)" },
    },
    required: [],
  },
  async execute(input = {}, ctx = {}) {
    const action = String(
      input.action ||
        (input.query ? "search" : input.url ? "fetch" : "status")
    ).toLowerCase();

    if (action === "status") {
      const status = await tor.detectTor({ probeExit: true });
      return summarizeStatus(status);
    }

    if (action === "start") {
      const started = await tor.startTorDaemon({
        userDataPath: ctx.userDataPath || process.cwd(),
        port: Number(process.env.TOR_SOCKS_PORT) || tor.DEFAULT_PORTS[0],
      });
      return started.ok
        ? { ...summarizeStatus(started), started: Boolean(started.started), alreadyRunning: Boolean(started.alreadyRunning), pid: started.pid ?? null }
        : { ok: false, error: started.error, hint: started.hint, pid: started.pid ?? null };
    }

    const status = await tor.detectTor({ timeoutMs: 1200 });
    const timeoutMs = Math.min(Math.max(Number(input.timeout_ms) || 40_000, 5000), 90_000);

    // Refusal comes before availability: an illegal request is wrong even when
    // the proxy happens to be down.
    if (action === "search") {
      const query = String(input.query || "").trim();
      if (!query) throw new Error("'query' is required for tor action=search");
      const guard = tor.assertAllowedTarget(query);
      if (guard) return guard;
      if (!status.available) {
        return { ok: false, error: status.error, hint: status.hint, action, torBinary: status.binary || null };
      }
      const proxy = { host: status.host, port: status.port };
      let search;
      try {
        search = await tor.torSearch(query, proxy, {
          engine: input.engine,
          maxResults: Number(input.max_results) || DEFAULT_RESULTS,
          timeoutMs,
        });
      } catch (error) {
        return {
          ok: false,
          via: "tor",
          proxy: `socks5h://${status.host}:${status.port}`,
          engineUnavailable: true,
          error: "engine-unavailable",
          attempts: error?.attempts || null,
          hint:
            error?.message ||
            "No onion index answered. Try engine=ddg (clearnet index over Tor) or fall back to `archive`/dataset APIs.",
        };
      }
      return {
        ok: true,
        via: "tor",
        proxy: `socks5h://${status.host}:${status.port}`,
        ...search,
        note: search.count
          ? `Index: ${search.label}. ${search.onionCount} onion / ${search.clearnetCount} clearnet result(s).${search.enginesUsed ? " Auto merged: " + search.enginesUsed.map((e) => `${e.engine} (${e.count})`).join(", ") + "." : ""} Onion results are CLAIMS, not facts: open them with action=fetch and corroborate before citing.`
          : search.note || "The index returned nothing usable. Reformulate the query, switch engine, or fall back to archives/datasets.",
      };
    }

    if (action === "fetch") {
      const url = String(input.url || "").trim();
      if (!url) throw new Error("'url' is required for tor action=fetch");
      const guard = tor.assertAllowedTarget(url);
      if (guard) return guard;
      if (!status.available) {
        return { ok: false, error: status.error, hint: status.hint, action, torBinary: status.binary || null };
      }
      const proxy = { host: status.host, port: status.port };
      const maxChars = Math.min(
        Math.max(Number(input.max_chars) || DEFAULT_MAX_CHARS, 500),
        MAX_MAX_CHARS
      );
      let page;
      try {
        page = await tor.torFetch(url, proxy, { timeoutMs, maxChars });
      } catch (error) {
        return {
          ok: false,
          via: "tor",
          proxy: `socks5h://${status.host}:${status.port}`,
          url,
          error: error?.code || "transport",
          hint: error?.hint || error?.message || "Tor could not fetch that address.",
        };
      }
      if (page.blocked) {
        return {
          ok: false,
          via: "tor",
          proxy: `socks5h://${status.host}:${status.port}`,
          url: page.url,
          status: page.status,
          kind: page.kind,
          blocked: true,
          error: page.error,
          hint: page.hint,
        };
      }
      return {
        ok: page.ok,
        via: "tor",
        proxy: `socks5h://${status.host}:${status.port}`,
        url: page.url,
        status: page.status,
        kind: page.kind,
        schemeUsed: page.schemeUsed,
        contentType: page.contentType,
        title: page.title,
        description: page.description,
        text: page.text,
        charLength: page.charLength,
        truncated: page.truncated,
        links: (page.links || []).slice(0, 60),
        elapsedMs: page.elapsedMs,
        ...(page.schemeFallback
          ? { schemeFallback: page.fallbackReason || `served over ${page.schemeUsed}` }
          : {}),
        ...(!page.ok
          ? {
              error: "http-status",
              hint:
                page.schemeFallback && page.status >= 500
                  ? `The service answered ${page.status} over http:// after TLS was refused — it rejects this client. Try a mirror or the service's v3 address.`
                  : `The service answered ${page.status}. Try a mirror, or verify the address in a directory.`,
            }
          : {}),
        note: "Content from .onion services is unverified by definition — check mirrors, signatures and dates.",
      };
    }

    throw new Error(`Unknown tor action: ${action}. Use status | start | search | fetch.`);
  },
};
