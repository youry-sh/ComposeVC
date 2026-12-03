/**
 * Address bar input → a URL for the Web Engine.
 *
 * The engine is for local projects first, so localhost / loopback / a private LAN
 * address / mDNS `.local` host / any host-with-port defaults to http://; a bare
 * public host without a port defaults to https://. Anything else is rejected at
 * this boundary so the rest of the workspace only ever sees a valid URL.
 */

/** One DNS label: unicode letters/digits/underscore inside, no edge hyphen. */
const HOST_LABEL_RE = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?$/u;

const PORT_RE = /^\d{1,5}$/;

/** Hostnames that are never served over TLS: loopback, mDNS and private LAN ranges. */
const LOCAL_HOST_RE =
  /^(?:localhost|[\w-]+\.localhost|[\w-]+\.local|0\.0\.0\.0|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})$/i;

function isValidHost(host: string): boolean {
  if (!host) return false;
  // IPv6 literal, e.g. "[::1]" or "[::ffff:127.0.0.1]".
  if (host.startsWith("[")) return /^\[[0-9a-f:.]+\]$/i.test(host);
  return host.split(".").every((label) => HOST_LABEL_RE.test(label));
}

function isLocalHost(host: string): boolean {
  if (host.startsWith("[")) {
    const bare = host.toLowerCase();
    return bare === "[::1]" || bare === "[::]" || bare === "[::ffff:127.0.0.1]";
  }
  return LOCAL_HOST_RE.test(host);
}

/**
 * Splits "host:port/path?query#hash" and validates the parts. The port is read
 * from the authority only — scanning the whole input for ":\d+" made a path like
 * "/docs:8080" or "?t=1:2" silently switch the scheme to http://.
 */
function parseAuthority(value: string): { host: string; port: string; path: string } | null {
  const cut = value.search(/[/?#]/);
  const authority = cut === -1 ? value : value.slice(0, cut);
  const path = cut === -1 ? "" : value.slice(cut);
  if (!authority) return null;

  let host = authority;
  let port = "";
  let hasPort = false;
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    if (end === -1) return null;
    host = authority.slice(0, end + 1);
    const after = authority.slice(end + 1);
    if (after) {
      if (!after.startsWith(":")) return null;
      hasPort = true;
      port = after.slice(1);
    }
  } else {
    const colon = authority.indexOf(":");
    if (colon !== -1) {
      host = authority.slice(0, colon);
      hasPort = true;
      port = authority.slice(colon + 1);
    }
  }

  // A colon that is not followed by a port means a bogus scheme, not a host.
  if (hasPort && !PORT_RE.test(port)) return null;
  if (!isValidHost(host)) return null;
  return { host, port, path };
}

export function normalizeUrl(raw: string): string | null {
  const input = String(raw ?? "").trim();
  if (!input) return null;
  if (/^https?:\/\//i.test(input)) return input;

  const parsed = parseAuthority(input.startsWith("//") ? input.slice(2) : input);
  if (!parsed) return null;
  const { host, port, path } = parsed;

  let scheme: "http" | "https" | null;
  if (port || isLocalHost(host)) scheme = "http";
  else if (host.includes(".") || host.startsWith("[")) scheme = "https";
  else scheme = null;
  if (!scheme) return null;

  return `${scheme}://${host}${port ? `:${port}` : ""}${path}`;
}
