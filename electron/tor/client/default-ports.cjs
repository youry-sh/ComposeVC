const { net } = require("./00-requires.cjs");


/**
 * Tor transport for the research tools.
 *
 * Everything goes through a local SOCKS5 port (system Tor on 9050, Tor Browser
 * on 9150, or TOR_SOCKS_PORT). `socks5h` is mandatory: .onion names must be
 * resolved by the proxy, never by the local resolver.
 *
 * The module also owns the safety gate and the "start a local daemon" helper —
 * it never installs anything and never touches the network without the proxy.
 */

const DEFAULT_PORTS = [9050, 9150];

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/124.0.0.0 Safari/537.36";

const MAX_REDIRECTS = 5;

const DEFAULT_TIMEOUT_MS = 30_000;

/** Onion circuits are slow: SecureDrop-style services routinely need 20–40 s. */
const ONION_TIMEOUT_MS = 45_000;

const MAX_BODY_BYTES = 4 * 1024 * 1024;


/**
 * Obvious acquisition/abuse intent — refused before any request leaves the
 * machine. The list targets intent, not vocabulary: "ransomware economics" or
 * "CSAM detection policy" are legitimate research, "ransomware for sale" is not.
 */
const BLOCKED_PATTERNS = [
  /\bcsam\b[^.]{0,60}\b(download|buy|trade|archive|share|collection|mega|links?|leak)\b/i,
  /\b(download|stream|buy|trade|share)\b[^.]{0,40}\bcsam\b/i,
  /\b(child|minor|underage)\s*(porn|pornography|sexual\s*abuse\s*(material|imagery|photos?|videos?)|nudes?)\b/i,
  /\blolicon\b/i,
  // Acquisition/deployment intent only: "ransomware economics" is legitimate research.
  /\b(ransomware|stealer\s*logs?|botnet|rat|exploit\s*kit|zero[- ]day)\b[^.]{0,50}\b(for\s*sale|source|builder|download|buy|hire|rent|deploy)\b/i,
  /\b(for\s*sale|selling|buy|purchase|order|hire)\b[^.]{0,50}\b(ransomware|stealer\s*logs?|botnet|exploit\s*kit|zero[- ]day)\b/i,
  /\b(fullz|carding|dumps?\s*with\s*pin)\b/i,
  /\bstolen\s*(cards?|credentials|accounts|data)\b[^.]{0,40}\b(for\s*sale|shop|market|vendor)\b/i,
  /\b(hitman|contract\s*kill|murder\s*for\s*hire)\b/i,
  /\b(human\s*trafficking|sex\s*slaves?)\b/i,
  /\b(fentanyl|methamphetamine|heroin|cocaine)\s*(for\s*sale|vendor|market|shop|buy|order)\b/i,
  /\b(buy|order|purchase)\s+(drugs?|weapons?|firearms?|explosives?)\b/i,
];


function assertAllowedTarget(text) {
  const haystack = String(text || "");
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(haystack)) {
      return {
        ok: false,
        blocked: true,
        reason:
          "Refused: the request targets illegal material (abuse, malware, stolen data, illegal sales or violence). " +
          "Ask for a lawful research angle instead — policy, harm reduction, security advisories or public data.",
      };
    }
  }
  return null;
}


function proxyUrl(proxy) {
  const host = proxy?.host || "127.0.0.1";
  const port = Number(proxy?.port) || DEFAULT_PORTS[0];
  // socks5h = let the proxy resolve names (required for .onion).
  return `socks5h://${host}:${port}`;
}


function loadSocksAgent() {
  try {
    const { SocksProxyAgent } = require("socks-proxy-agent");
    return SocksProxyAgent;
  } catch {
    return null;
  }
}


function loadCheerio() {
  try {
    return require("cheerio");
  } catch {
    return null;
  }
}


function probePort(port, timeoutMs = 1200, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}


function candidatePorts() {
  const fromEnv = Number(process.env.TOR_SOCKS_PORT);
  const ports = [];
  if (Number.isFinite(fromEnv) && fromEnv > 0 && fromEnv < 65536) ports.push(fromEnv);
  for (const port of DEFAULT_PORTS) if (!ports.includes(port)) ports.push(port);
  return ports;
}
module.exports = { DEFAULT_PORTS, UA, MAX_REDIRECTS, DEFAULT_TIMEOUT_MS, ONION_TIMEOUT_MS, MAX_BODY_BYTES, BLOCKED_PATTERNS, assertAllowedTarget, proxyUrl, loadSocksAgent, loadCheerio, probePort, candidatePorts };
