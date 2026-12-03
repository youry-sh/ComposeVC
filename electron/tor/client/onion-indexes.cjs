

/* ── onion search ─────────────────────────────────────────────────────────── */

const ONION_INDEXES = {
  /*
   * Verified against a live Tor circuit on 2026-11-06:
   *   torch     — server-rendered HTML results (.result blocks), real onion index.
   *   ddg       — DuckDuckGo's onion front-end: no JavaScript, but it serves the
   *               CLEARNET index through Tor, so it is labelled as such.
   *   ahmia     — results page is JavaScript-only since 2026; kept for the day it
   *               returns HTML again, and reported as engine-unavailable otherwise.
   *   excavator — NOT wired: its result page for a neutral query ("privacy")
   *               returned child-abuse listings. A tool never ships that surface.
   */
  torch: {
    label: "Torch (onion index)",
    kind: "onion",
    host: "torchdeedp3i2jigzjdmfpn5ttjhthh5wbmda2rr3jvqjg5p77c54dqd.onion",
    url: (query) =>
      `http://torchdeedp3i2jigzjdmfpn5ttjhthh5wbmda2rr3jvqjg5p77c54dqd.onion/search?query=${encodeURIComponent(query)}`,
  },
  ddg: {
    label: "DuckDuckGo over Tor (clearnet index)",
    kind: "clearnet",
    host: "duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion",
    // The onion front-end answers without JavaScript and is the most reliable
    // index reachable from Tor today (results are mostly clearnet pages).
    url: (query) =>
      `https://duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion/html/?q=${encodeURIComponent(query)}`,
  },
  onionland: {
    label: "OnionLand (curated onion index)",
    kind: "onion",
    host: "3bbad7fauom4d6sgppalyqddsqbf5u5p56b5k5uk2zxsy3d6ey2jobad.onion",
    // Results are wrapped in /r?s=<token> redirects; they are resolved in
    // parallel after parsing so the model gets real onion hosts, not tokens.
    resolveLinks: true,
    url: (query) =>
      `http://3bbad7fauom4d6sgppalyqddsqbf5u5p56b5k5uk2zxsy3d6ey2jobad.onion/search?q=${encodeURIComponent(query)}`,
  },
  ahmia: {
    label: "Ahmia (JavaScript-only)",
    kind: "onion",
    jsOnly: true,
    host: "juhanurmihxlp77nkq76byazcldy2hlmovfu2epvl5ankdibsot4csyd.onion",
    // Ahmia moved to a JavaScript-only results page; it is kept for the day it
    // returns HTML again, and reported honestly when it does not.
    url: (query) => `https://ahmia.fi/search/?q=${encodeURIComponent(query)}`,
  },
};


/** Default search order for engine=auto: real onion indexes, then the fallback. */
const AUTO_ENGINES = ["torch", "onionland", "ddg"];


/** Never report an index's own door as a search result. */
const INDEX_SELF_HOSTS = new Set(
  Object.values(ONION_INDEXES)
    .map((engine) => engine.host)
    .filter(Boolean)
);


/**
 * Onion indexes are unfiltered mirrors of the darknet: a neutral query can
 * return abuse material or shop fronts. These rules drop such rows before they
 * reach the model, and the count of dropped rows is reported honestly.
 */
const RESULT_ABUSE_PATTERNS = [
  /\bcsam\b/i,
  /child\s*(porn|pornography|sexual\s*abuse|nudes?)/i,
  /\b(lolicon|pedohub|onlykids|kidflix|babytube)\b/i,
  /\b(cp|child)\s*(links?|videos?|pics?|platform)\b/i,
];


const RESULT_COMMERCE = /\b(shop|store|market|marketplace|vendor|escrow|buy|order|cart|price|sale)\b/i;

const RESULT_ILLEGAL_GOODS = /\b(drugs?|narcotics?|opioids?|meds?|pharma|pills?|weed|cannabis|cocaine|heroin|meth|fentanyl|mdma|lsd|amphetamine|methamphetamine|weapons?|guns?|firearms?|explosives?)\b/i;

const RESULT_ILLEGAL_TRADE = /\b(carding|fullz|dumps?|combo\s*list|stolen|weapons?|guns?|firearms?|explosives?|counterfeit)\b/i;

const RESULT_VIOLENCE = /\b(hitman|contract\s*kill|murder\s*for\s*hire|trafficking)\b/i;

/**
 * Criminal catalog vocabulary. A .onion row whose title/snippet reads like this
 * is a shop index, not a page — drop it even without a commerce word next to it.
 */
const RESULT_DARKNET_CRIME = /\b(carding|fullz|dumps?|combo\s*list|cvv|bank\s*logs?|paypal\s*logs?|money\s*transfer|money\s*counterfeits?|counterfeits?|hacking|hacked\s*accounts|accounts?\s*(for\s*sale|shop)|cashout|clone\s*cards?)\b/i;

/** Directory farms: "fresh onion links", "hidden wiki", "torlib"… */
const RESULT_FARM = /\b(hidden\s*wiki|fresh\s*(onion\s*)?links?|onion\s*links?|darknet\s*links?|torlib|tor\s*links?|link\s*(list|directory)|onion\s*directory|deep\s*web\s*links?)\b/i;

/** Query-string/URL shapes that are never a source: wiki edit/diff/history pages. */
const JUNK_URL_RE = /(?:[?&]action=(?:edit|diff|history|raw)\b|\/Special:|[?&]oldid=|\/w\/index\.php\?title=[^&]*&action=)/i;

/** A .onion titled like a shop is a darknet shop; research wording is exempt. */
const RESULT_DARKNET_COMMERCE = /\b(shop|store|market|marketplace|vendor|escrow)\b/i;

const RESULT_RESEARCH = /\b(research|analysis|report|study|news|wiki|journal|university|brief|paper)\b/i;


function isDisallowedResult(title, url, snippet, options = {}) {
  const text = `${title || ""} ${snippet || ""} ${url || ""}`;
  if (RESULT_ABUSE_PATTERNS.some((pattern) => pattern.test(text))) return true;
  if (RESULT_VIOLENCE.test(text)) return true;
  if (RESULT_COMMERCE.test(text) && RESULT_ILLEGAL_GOODS.test(text)) return true;
  if (RESULT_COMMERCE.test(text) && RESULT_ILLEGAL_TRADE.test(text)) return true;
  const onion = options.onion ?? /\.onion(\/|$)/i.test(String(url || ""));
  if (onion && RESULT_DARKNET_CRIME.test(`${title || ""} ${snippet || ""}`)) return true;
  if (onion && RESULT_DARKNET_COMMERCE.test(text) && !RESULT_RESEARCH.test(text)) return true;
  return false;
}
module.exports = { ONION_INDEXES, AUTO_ENGINES, INDEX_SELF_HOSTS, RESULT_ABUSE_PATTERNS, RESULT_COMMERCE, RESULT_ILLEGAL_GOODS, RESULT_ILLEGAL_TRADE, RESULT_VIOLENCE, RESULT_DARKNET_CRIME, RESULT_FARM, JUNK_URL_RE, RESULT_DARKNET_COMMERCE, RESULT_RESEARCH, isDisallowedResult };
