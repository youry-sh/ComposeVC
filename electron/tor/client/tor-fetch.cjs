const { readHtml } = require("./00-requires.cjs");
const { ONION_TIMEOUT_MS, DEFAULT_TIMEOUT_MS } = require("./default-ports.cjs");
const { fetchWithRedirects } = require("./tor-request.cjs");
const { explainTorError, looksAbusive } = require("./is-junk-result-url.cjs");


async function torFetch(url, proxy, options = {}) {
  const maxChars = Math.min(Math.max(Number(options.maxChars) || 6000, 300), 30_000);
  let parsed;
  try {
    parsed = new URL(String(url || "").trim());
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  const host = parsed.hostname;
  const isOnion = /\.onion$/i.test(host);
  // Respect the scheme the caller asked for, then try the other one. Onion
  // services are inconsistent: many SecureDrop instances listen on :80 only,
  // while Proton/DDG serve TLS. Reporting a "fallback" is only honest when the
  // first scheme actually failed, so we keep its real reason.
  const schemes = isOnion
    ? [parsed.protocol, parsed.protocol === "https:" ? "http:" : "https:"]
    : [parsed.protocol];
  const requestOptions = {
    ...options,
    timeoutMs: options.timeoutMs || (isOnion ? ONION_TIMEOUT_MS : DEFAULT_TIMEOUT_MS),
  };

  let response = null;
  let schemeUsed = parsed.protocol;
  let lastError = null;
  let primaryFailure = null;
  const attempts = [];
  /** Tor rejects a stream right after a failed CONNECT until a new circuit is up. */
  const TRANSIENT = new Set(["socks-failure", "onion-unreachable", "network-unreachable"]);
  const RETRY_DELAYS = [700, 1600];
  for (const scheme of schemes) {
    const candidate = new URL(parsed.toString());
    candidate.protocol = scheme;
    // Never carry a default port across a scheme switch (:443 over http is wrong).
    if (/^\d+$/.test(candidate.port) && ["80", "443"].includes(candidate.port)) candidate.port = "";
    let schemeDone = false;
    for (let tryIndex = 0; tryIndex <= RETRY_DELAYS.length && !schemeDone; tryIndex += 1) {
      // eslint-disable-next-line no-await-in-loop
      try {
        const attempt = await fetchWithRedirects(candidate.toString(), proxy, requestOptions);
        response = attempt;
        schemeUsed = scheme;
        schemeDone = true;
        if (attempt.status < 500) break;
        // 5xx: keep it as a last resort and let the other scheme try.
        if (scheme === parsed.protocol) primaryFailure = `${scheme}// answered ${attempt.status}`;
      } catch (error) {
        lastError = error;
        const info = explainTorError(error?.message, host);
        if (tryIndex < RETRY_DELAYS.length && TRANSIENT.has(info.code)) {
          // Give Tor a moment to build a fresh circuit, then retry the same scheme.
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[tryIndex]));
          continue;
        }
        attempts.push(`${scheme}// ${info.code}`);
        if (scheme === parsed.protocol) primaryFailure = `${scheme}// ${info.code}: ${info.hint || error?.message}`;
        schemeDone = true;
      }
    }
    if (response && response.status < 500) break;
  }

  if (!response) {
    const message = lastError?.message || "no scheme answered";
    const explained = explainTorError(message, host);
    const failure = new Error(
      attempts.length > 1
        ? `${message} — ${explained.hint || ""} Tried: ${attempts.join(" | ")}`
        : explained.hint
          ? `${message} — ${explained.hint}`
          : message
    );
    failure.code = explained.code;
    failure.hint = explained.hint || null;
    failure.attempts = attempts;
    throw failure;
  }
  const schemeFallback = schemeUsed !== parsed.protocol;

  const contentType = String(response.headers?.["content-type"] || "");
  const result = {
    ok: response.status >= 200 && response.status < 400,
    url: response.url,
    finalUrl: options.upstream || response.url,
    status: response.status,
    contentType,
    bytes: response.bytes,
    truncated: response.truncated,
    elapsedMs: response.elapsedMs,
    kind: isOnion ? "onion" : "clearnet",
    schemeUsed,
    title: "",
    text: "",
    links: [],
    ...(schemeFallback
      ? {
          schemeFallback: true,
          fallbackReason: primaryFailure || `${parsed.protocol}// did not answer`,
        }
      : {}),
  };

  if (/json/i.test(contentType)) {
    result.text = response.body.slice(0, maxChars);
    try {
      result.json = JSON.parse(response.body);
    } catch {
      /* not JSON after all */
    }
    return result;
  }

  if (/html|xml/i.test(contentType) || /^\s*</.test(response.body)) {
    const readable = readHtml(response.body, response.url, {
      links: options.includeLinks !== false,
      maxLinks: 120,
    });
    result.title = readable.title;
    if (readable.description) result.description = readable.description;
    result.charLength = readable.text.length;
    result.text =
      readable.text.length > maxChars ? `${readable.text.slice(0, maxChars)}\n… [truncated]` : readable.text;
    result.links = readable.links;
  } else {
    result.text = response.body.slice(0, maxChars);
  }

  // Last gate: never hand abuse material to the model, even if the URL looked
  // innocent. The body is dropped, the refusal is explicit.
  if (looksAbusive(`${result.title}\n${result.text.slice(0, 2500)}`)) {
    return {
      ok: false,
      blocked: true,
      error: "blocked-content",
      kind: result.kind,
      url: result.url,
      status: result.status,
      title: result.title,
      hint: "Refused: the page carries abuse material. Nothing from it is returned.",
    };
  }

  return result;
}
module.exports = { torFetch };
