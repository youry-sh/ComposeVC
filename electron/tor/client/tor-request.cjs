const { https, http } = require("./00-requires.cjs");
const { loadSocksAgent, DEFAULT_TIMEOUT_MS, MAX_BODY_BYTES, proxyUrl, UA, MAX_REDIRECTS } = require("./default-ports.cjs");
const p03 = require("./start-tor-daemon.cjs");


/**
 * One HTTP(S) request through the SOCKS proxy. Redirects are handled by the
 * caller so each hop is re-validated and re-counted.
 */
function torRequest(url, proxy, options = {}) {
  const SocksProxyAgent = loadSocksAgent();
  if (!SocksProxyAgent) {
    return Promise.reject(
      new Error("Tor transport dependency missing: `socks-proxy-agent` is not installed.")
    );
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return Promise.reject(new Error(`Invalid URL: ${url}`));
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return Promise.reject(new Error(`Unsupported protocol: ${parsed.protocol}`));
  }
  const isOnion = /\.onion$/i.test(parsed.hostname);
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes || MAX_BODY_BYTES;
  const agent = new SocksProxyAgent(proxyUrl(proxy));
  const lib = parsed.protocol === "https:" ? https : http;

  const requestOptions = {
    method: options.method || "GET",
    agent,
    headers: {
      "user-agent": options.userAgent || UA,
      accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5",
      "accept-language": options.language || "en-US,en;q=0.9",
      "accept-encoding": "gzip, deflate, br",
      ...(options.headers || {}),
    },
  };
  if (parsed.protocol === "https:") {
    // Onion services routinely use self-signed certificates and there is no CA
    // path for them; clearnet keeps normal verification.
    if (isOnion) requestOptions.rejectUnauthorized = false;
    requestOptions.servername = parsed.hostname;
  }

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const req = lib.request(parsed, requestOptions, (res) => {
      const chunks = [];
      let size = 0;
      let truncated = false;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          truncated = true;
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const body = p03.decodeBody(raw, res.headers["content-encoding"]).toString("utf8");
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body,
          bytes: size,
          truncated,
          url: parsed.toString(),
          elapsedMs: Date.now() - startedAt,
        });
      });
      res.on("error", (error) => reject(error));
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`tor timeout after ${timeoutMs}ms: ${parsed.hostname}`));
    });
    req.on("error", (error) => {
      const message = error instanceof Error ? error.message : String(error);
      reject(new Error(`Tor request failed (${parsed.hostname}): ${message}`));
    });
    req.end();
  });
}


/**
 * Fetch any http(s) URL — clearnet or .onion — through Tor and return readable
 * text, a title, and the outbound links (the scout follows them in a later step).
 */
/** Follow HTTP redirects inside the Tor tunnel (each hop re-validated). */
async function fetchWithRedirects(url, proxy, options = {}) {
  let current = String(url || "").trim();
  if (!current) throw new Error("'url' is required");
  let lastResponse = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    // eslint-disable-next-line no-await-in-loop
    const response = await torRequest(current, proxy, options);
    lastResponse = response;
    const location = response.headers?.location;
    if ([301, 302, 303, 307, 308].includes(response.status) && location && hop < MAX_REDIRECTS) {
      try {
        current = new URL(String(location), current).toString();
      } catch {
        break;
      }
      continue;
    }
    break;
  }
  return lastResponse;
}
exports.torRequest = torRequest;
exports.fetchWithRedirects = fetchWithRedirects;
