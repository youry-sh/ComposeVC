const fs = require("fs");

/**
 * HTML → readable text, shared by the research transports (Tor fetch, archive
 * snapshots). One junk-selector policy for every "open the page and read it"
 * path, so the agent compares like with like.
 */

let cheerioModule;
function loadCheerio() {
  if (cheerioModule !== undefined) return cheerioModule;
  try {
    // eslint-disable-next-line global-require
    cheerioModule = require("cheerio");
  } catch {
    cheerioModule = null;
  }
  return cheerioModule || null;
}

const JUNK_SELECTOR =
  "script, style, noscript, svg, form, iframe, nav, header, footer, aside, " +
  "[role='navigation'], [role='banner'], [role='contentinfo'], [aria-hidden='true']";

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  sbquo: "‚",
  bdquo: "„",
  middot: "·",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  plusmn: "±",
  times: "×",
  divide: "÷",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  sup2: "²",
  sup3: "³",
  micro: "µ",
  para: "¶",
  sect: "§",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  larr: "←",
  rarr: "→",
  uarr: "↑",
  darr: "↓",
  harr: "↔",
  zwj: "\u200d",
  zwnj: "\u200c",
  shy: "\u00ad",
  iexcl: "¡",
  iquest: "¿",
  dagger: "†",
  Dagger: "‡",
  // Apostrophes that text scrapers meet instead of "'".
  rsquor: "’",
  lsquor: "‘",
};

// HTML numeric references in the C1 range are remapped (Windows-1252), and a
// few code points are simply not characters to emit in readable text.
const C1_REPLACEMENTS = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178,
};

function fromEntityCode(code) {
  // `&#0;` must stay untouched like any other invalid reference — returning
  // null here lets the caller emit the raw match instead of a U+FFFD.
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return null;
  const mapped = Object.prototype.hasOwnProperty.call(C1_REPLACEMENTS, code) ? C1_REPLACEMENTS[code] : code;
  // NUL, C0 controls (except TAB/LF/CR) and DEL are not readable text; HTML
  // also treats isolated surrogates as invalid character references.
  if (mapped < 0x20 && mapped !== 0x09 && mapped !== 0x0a && mapped !== 0x0d) return null;
  if (mapped === 0x7f) return null;
  if (mapped >= 0xd800 && mapped <= 0xdfff) return null;
  // fromCodePoint only throws on non-integers/out-of-range, already excluded above.
  return String.fromCodePoint(mapped);
}

function decodeEntitiesOnce(value) {
  return String(value || "").replace(
    /&(?:#[xX]([0-9a-fA-F]{1,8})|#([0-9]{1,10})|([a-zA-Z][a-zA-Z0-9]{1,31}));/g,
    (match, hex, dec, name) => {
      if (hex !== undefined) {
        const char = fromEntityCode(parseInt(hex, 16));
        return char === null ? match : char;
      }
      if (dec !== undefined) {
        const char = fromEntityCode(parseInt(dec, 10));
        return char === null ? match : char;
      }
      if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) return NAMED_ENTITIES[name];
      const lower = name.toLowerCase();
      if (lower !== name && Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)) {
        return NAMED_ENTITIES[lower];
      }
      // Named entities without the canonical case (e.g. "AMP;") stay literal.
      return match;
    }
  );
}

/**
 * Decodes character references in one pass. `&amp;lt;` must survive as literal
 * text "<" — one pass, not a loop that would keep unwinding nested encodings —
 * and numeric references without a trailing ";"/out of range stay untouched.
 */
function decodeEntities(value) {
  return decodeEntitiesOnce(value);
}

/**
 * Last-resort HTML → text conversion for when cheerio is unavailable. A plain
 * `/<[^>]+>/` strip left <script>/<style> bodies in the text and kept raw
 * entities ("&amp;", "&#8212;"), so the fallback read looked nothing like the
 * cheerio path.
 */
const BLOCK_TAGS = new Set([
  "p", "div", "li", "tr", "td", "th", "br", "hr",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "blockquote", "pre", "section", "article", "table", "ul", "ol", "dl", "dd", "dt",
  "body", "main", "figure", "figcaption", "form", "address",
]);

/**
 * Single linear scan over tags. `[^>]*` never nested, so there is no
 * backtracking cliff; block tags become a newline so the fallback keeps the
 * same paragraph rhythm as the cheerio path.
 */
function replaceTags(html) {
  let out = "";
  let index = 0;
  const length = html.length;
  while (index < length) {
    const open = html.indexOf("<", index);
    if (open === -1) {
      out += html.slice(index);
      break;
    }
    out += html.slice(index, open);
    const close = html.indexOf(">", open + 1);
    if (close === -1) {
      // Unterminated "<" (truncated markup): drop the rest rather than emit it raw.
      break;
    }
    const tag = html.slice(open + 1, close);
    const nameMatch = /^\s*\/?\s*([a-zA-Z][a-zA-Z0-9]*)/.exec(tag);
    const name = nameMatch ? nameMatch[1].toLowerCase() : "";
    out += BLOCK_TAGS.has(name) ? "\n" : " ";
    index = close + 1;
  }
  return out;
}

/**
 * Removes comments and the *content* of script/style/etc. Line-based and
 * anchored regexes like /<script\b[^>]*>[\s\S]*?<\/script>/i blow up
 * (catastrophic backtracking) on a page with thousands of "<script" prefixes
 * and no closing tag, so junk blocks are closed by a single forward scan.
 */
function stripJunk(html) {
  const closers = {
    template: /<\/template\s*>/gi,
    noscript: /<\/noscript\s*>/gi,
    style: /<\/style\s*>/gi,
    script: /<\/script\s*>/gi,
    head: /<\/head\s*>/gi,
  };
  const openers = {
    script: /<script\b/gi,
    style: /<style\b/gi,
    noscript: /<noscript\b/gi,
    template: /<template\b/gi,
    head: /<head\b/gi,
  };
  // Pick the nearest one of the remaining openers so text before it is kept.
  const advance = (text, from) => {
    let best = -1;
    let bestName = "";
    for (const name of Object.keys(openers)) {
      openers[name].lastIndex = from;
      const hit = openers[name].exec(text);
      if (hit && (best === -1 || hit.index < best)) {
        best = hit.index;
        bestName = name;
      }
    }
    return best === -1 ? null : { index: best, name: bestName };
  };

  let out = "";
  let index = 0;
  for (;;) {
    const found = advance(html, index);
    if (!found) {
      out += html.slice(index);
      break;
    }
    out += html.slice(index, found.index);
    const closer = closers[found.name];
    closer.lastIndex = found.index;
    const end = closer.exec(html);
    if (!end) {
      // Unclosed junk block: it swallowed the remainder of the document.
      break;
    }
    out += " ";
    index = end.index + end[0].length;
  }
  return out;
}

function stripHtml(html) {
  const source = String(html || "");
  const withoutComments = stripJunk(source).replace(/<!--[\s\S]*?-->/g, " ");
  return decodeEntities(replaceTags(withoutComments));
}

function cleanText(value) {
  return String(value == null ? "" : value)
    .replace(/\r\n?/g, "\n")
    // NBSP / narrow NBSP first: `[ \t]+` below does not match them, so a line of
    // "\u00a0" would survive as a "blank" line after the newline collapse.
    .replace(/[\u00a0\u202f]/g, " ")
    // A UTF-8 page saved without a charset meta arrives as literal NUL bytes.
    .replace(/\u0000/g, "")
    .replace(/[ \t]+/g, " ")
    // Collapse runs of blank lines, including whitespace-only ones split across
    // the ends of the previous pass ("a\n \n\n \nb" → one blank line).
    .replace(/\n(?:[ \t]*\n)+/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

/**
 * Strips characters a reader must never see: the U+FFFD replacement that htmlparser2
 * emits for invalid references (`&#0;`) and C0/C1 controls surviving in the DOM.
 * cleanText only handles NUL-adjacent blank lines, so this runs after it.
 */
function stripControlChars(value) {
  return String(value == null ? "" : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/g, "")
    .replace(/[ \t]+\n/g, "\n");
}

/**
 * @returns {{ title: string, description: string, text: string, links: Array<{url:string,text:string}> }}
 */
function readHtml(html, baseUrl, options = {}) {
  const cheerio = loadCheerio();
  if (!cheerio) {
    // No parser available: fall back to tag stripping rather than failing the fetch.
    return {
      title: "",
      description: "",
      text: cleanText(stripHtml(html)),
      links: [],
    };
  }
  const $ = cheerio.load(String(html || ""));
  const title = cleanText($("title").first().text()).slice(0, 300);
  // Meta names are case-insensitive in HTML; `attr` lowercases tag/attr names but
  // not the value, so a page with NAME="Description" was read as no description.
  const metaDesc = $('meta[name]')
    .filter((_, element) => String($(element).attr("name") || "").trim().toLowerCase() === "description")
    .first()
    .attr("content");
  const description = cleanText(metaDesc || "").slice(0, 500);

  $(JUNK_SELECTOR).remove();

  // Block-level elements carry the reading rhythm: without a separator cheerio
  // glues "headingparagraphlink" into one word, which costs tokens and meaning.
  $("p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre, section, article, header, footer, br").each(
    (_, element) => {
      const tag = element.tagName;
      if (tag === "br") {
        $(element).replaceWith("\n");
        return;
      }
      // Append the separator *after* the block's own content; before it, the
      // block's text would be glued to the following sibling ("threefour").
      $(element).append("\n");
      if (tag === "p" || tag === "div" || tag === "li" || tag === "tr") {
        $(element).prepend("\n");
      }
    }
  );

  const main = $("main, article, [role='main']").first();
  const root = main.length ? main : $("body");
  const text = stripControlChars(cleanText(root.text()));

  const links = [];
  if (options.links !== false) {
    // `options.maxLinks || 80` turned an explicit 0 into 80; only a missing or
    // non-numeric limit should fall back to the default.
    const maxLinks = Number.isFinite(Number(options.maxLinks))
      ? Math.max(0, Math.floor(Number(options.maxLinks)))
      : 80;
    const seen = new Set();
    $("a[href]").each((_, element) => {
      if (links.length >= maxLinks) return;
      const href = $(element).attr("href");
      if (!href) return;
      let absolute;
      try {
        absolute = new URL(href, baseUrl).toString();
      } catch {
        return;
      }
      if (!/^https?:\/\//i.test(absolute) || seen.has(absolute)) return;
      seen.add(absolute);
      links.push({
        url: absolute,
        text: cleanText($(element).text()).slice(0, 140),
      });
    });
  }

  return { title, description, text, links };
}

/** Read an HTML file from disk (fixtures, saved snapshots). */
function readHtmlFile(filePath, baseUrl = "file:///", options = {}) {
  const html = fs.readFileSync(filePath, "utf8");
  return readHtml(html, baseUrl, options);
}

module.exports = { readHtml, readHtmlFile, cleanText };
