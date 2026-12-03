"use strict";

/**
 * Skill search engine — one ranking used everywhere a skill is looked up by
 * words: the system-prompt catalog, the agent's `skill` tool (action=search)
 * and the composer's `@skill` picker.
 *
 * Built for libraries of hundreds of skills, where plain substring matching
 * drowns the right skill in noise:
 *
 *   - BM25F over weighted fields (name > slug > tags > description > body);
 *   - tokens split on separators, camelCase and digits, Unicode-aware;
 *   - light EN/RU stemming, so "testing"/"tests"/"тестов" meet "test";
 *   - a RU→EN dev-term bridge, so a Russian request finds English skills;
 *   - prefix matching (typing "@reac" finds "react-*") and typo tolerance
 *     (bounded Damerau-Levenshtein), each with a reduced weight;
 *   - coverage and phrase bonuses, so a skill matching every query word beats
 *     one that repeats a single word many times.
 *
 * Pure module: no fs, no IPC. The index is cached by a cheap signature of the
 * input documents, so repeated searches over an unchanged library are O(query).
 */

const FIELD_WEIGHTS = Object.freeze({
  name: 3.2,
  slug: 2.6,
  tags: 2.2,
  description: 1.4,
  body: 0.45,
});

const BM25_K1 = 1.2;
const BM25_B = 0.6;
const PREFIX_FACTOR = 0.7;
const FUZZY_FACTOR = 0.45;
const BRIDGE_FACTOR = 0.85;
const MAX_BODY_CHARS = 6000;
const MAX_TERM_EXPANSIONS = 12;

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "by", "is", "are", "be",
  "it", "this", "that", "as", "at", "from", "use", "using", "when", "how", "do", "my", "me", "your",
  "и", "в", "во", "на", "с", "со", "по", "для", "из", "к", "ко", "о", "об", "а", "но", "или", "что",
  "как", "это", "мне", "мой", "моя", "мои", "не", "да", "же", "бы", "ли", "у", "от", "до", "за",
  "сделай", "сделать", "нужно", "надо", "можно", "хочу", "пожалуйста",
]);

/**
 * Russian (and Ukrainian) developer vocabulary → English terms found in skill
 * names/descriptions. Keys are stems (see `stem`), values are English stems.
 */
const RU_EN_BRIDGE = Object.freeze({
  тест: ["test"], тестирован: ["test"], юнит: ["unit"], дизайн: ["design", "ui"], интерфейс: ["ui", "interfac"],
  кнопк: ["button"], стил: ["style", "css"], цвет: ["color", "theme"], тем: ["theme"], верстк: ["layout", "html", "css"],
  баз: ["databas", "db"], данн: ["data"], запрос: ["query", "request"], таблиц: ["table", "sheet"],
  документ: ["doc", "document"], документац: ["doc", "document"], презентац: ["present", "slide", "deck", "pptx"],
  слайд: ["slide", "deck"], таблиц_excel: ["excel", "xlsx"], ворд: ["word", "docx"], пдф: ["pdf"],
  картинк: ["imag"], изображен: ["imag"], фото: ["imag", "photo"], видео: ["video"], аудио: ["audio"], звук: ["audio", "sound"],
  безопасн: ["secur"], уязвим: ["vulnerab", "secur"], аудит: ["audit"], пароль: ["password", "secret"],
  деплой: ["deploy"], развертыван: ["deploy"], сервер: ["server"], докер: ["docker"], контейнер: ["contain", "docker"],
  гит: ["git"], коммит: ["commit", "git"], ветк: ["branch", "git"], релиз: ["releas"], сборк: ["build"],
  ошибк: ["error", "bug", "debug"], баг: ["bug", "debug"], отладк: ["debug"], лог: ["log"], производительн: ["perform"],
  оптимизац: ["optim", "perform"], рефактор: ["refactor"], рефакторинг: ["refactor"], код: ["code"], ревью: ["review"],
  проверк: ["review", "check", "verifi"], поиск: ["search"], парс: ["pars", "scrap"], парсинг: ["pars", "scrap"],
  скрап: ["scrap"], браузер: ["browser"], сайт: ["web", "site"], веб: ["web"], страниц: ["page"], api: ["api"],
  апи: ["api"], бот: ["bot"], телеграм: ["telegram"], почт: ["email", "mail"], письм: ["email", "mail"],
  перевод: ["translat"], текст: ["text", "write"], писат: ["write", "writ"], стат: ["articl", "write"],
  агент: ["agent"], модел: ["model"], промпт: ["prompt"], скилл: ["skill"], навык: ["skill"], инструмент: ["tool"],
  мобильн: ["mobil"], андроид: ["android"], айос: ["ios"], игр: ["game"], анимац: ["animat"],
  график: ["chart", "graph"], диаграмм: ["diagram", "chart"], аналитик: ["analyt"], отчет: ["report"], отчёт: ["report"],
  миграц: ["migrat"], схем: ["schema"], типизац: ["type", "typescript"], тип: ["type"], реакт: ["react"],
  питон: ["python"], джава: ["java"], скрипт: ["script"], терминал: ["terminal", "shell", "cli"], консол: ["consol", "cli"],
  файл: ["file"], архив: ["archiv", "zip"], шифрован: ["encrypt", "crypto"], крипт: ["crypto"], сет: ["network"],
  прокси: ["proxi"], мониторинг: ["monitor"], уведомлен: ["notif"], календар: ["calendar"], планирован: ["plan", "schedul"],
});

/* ------------------------------------------------------------- tokenizing */

/** Accents are dropped, but the breve (U+0306) survives so «й» stays «й», not «и». */
const COMBINING_MARKS = /[\u0300-\u0305\u0307-\u036f]/g;

function normalizeText(value) {
  return String(value == null ? "" : value)
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .normalize("NFC")
    .replace(/ё/g, "е")
    .replace(/Ё/g, "Е");
}

/** Split camelCase / PascalCase / letter-digit boundaries before lower-casing. */
function splitWords(value) {
  return normalizeText(value)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/(\p{L})(\p{N})/gu, "$1 $2")
    .replace(/(\p{N})(\p{L})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const EN_SUFFIXES = ["ational", "ization", "ations", "ation", "ments", "ment", "ness", "ings", "ing", "ies", "ied", "ers", "er", "ed", "es", "ly", "s"];
const RU_SUFFIXES = [
  "иями", "ями", "ами", "ого", "его", "ому", "ему", "ыми", "ими", "ться", "тся", "ешь", "ете", "ить", "ать", "ять",
  "ение", "ения", "ений", "ании", "ание", "ания", "ость", "ости", "ий", "ый", "ой", "ая", "яя", "ое", "ее", "ые", "ие",
  "ов", "ев", "ам", "ям", "ах", "ях", "ом", "ем", "ую", "юю", "ей", "ия", "ию", "ии", "ть", "а", "я", "ы", "и", "у", "ю", "е", "о", "ь",
];

/** Tiny suffix stripper (not a real stemmer — only has to be consistent). */
function stem(word) {
  const token = String(word || "");
  if (token.length <= 3 || /^\p{N}+$/u.test(token)) return token;
  const cyrillic = /[\u0400-\u04ff]/.test(token);
  const suffixes = cyrillic ? RU_SUFFIXES : EN_SUFFIXES;
  for (const suffix of suffixes) {
    if (token.length - suffix.length >= 3 && token.endsWith(suffix)) {
      let base = token.slice(0, -suffix.length);
      if (!cyrillic && suffix === "ies") base += "y";
      return base;
    }
  }
  return token;
}

/** Search tokens of a text: stemmed, stop words removed. */
function tokenize(value) {
  const out = [];
  for (const word of splitWords(value)) {
    if (STOP_WORDS.has(word)) continue;
    if (word.length < 2 && !/\p{N}/u.test(word)) continue;
    out.push(stem(word));
  }
  return out;
}

/* ----------------------------------------------------------------- fuzzy */

/** Damerau-Levenshtein (optimal string alignment) with an early exit above `max`. */
function editDistance(a, b, max) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  let prevPrev = null;
  let prev = new Array(cols);
  for (let j = 0; j < cols; j += 1) prev[j] = j;
  for (let i = 1; i < rows; i += 1) {
    const current = new Array(cols);
    current[0] = i;
    let rowMin = current[0];
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, current[j - 1] + 1, prev[j - 1] + cost);
      if (prevPrev && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prevPrev[j - 2] + 1);
      }
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    prevPrev = prev;
    prev = current;
  }
  return prev[cols - 1];
}

function allowedTypos(term) {
  if (term.length >= 8) return 2;
  if (term.length >= 4) return 1;
  return 0;
}

/* ----------------------------------------------------------------- index */

function fieldText(doc, field) {
  const value = doc[field];
  if (Array.isArray(value)) return value.join(" ");
  if (field === "body") return String(value == null ? "" : value).slice(0, MAX_BODY_CHARS);
  return String(value == null ? "" : value);
}

function docSignature(docs) {
  let hash = 2166136261;
  const feed = (text) => {
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  };
  for (const doc of docs) {
    feed(String(doc.id));
    feed("\u0001");
    for (const field of Object.keys(FIELD_WEIGHTS)) {
      const text = fieldText(doc, field);
      feed(String(text.length));
      feed(text.slice(0, 64));
    }
  }
  return `${docs.length}:${hash >>> 0}`;
}

/**
 * Build a BM25F index.
 * @param {{id: string, name?: string, slug?: string, tags?: string[]|string, description?: string, body?: string}[]} docs
 */
function buildIndex(docs) {
  const list = Array.isArray(docs) ? docs.filter((doc) => doc && doc.id != null) : [];
  const fields = Object.keys(FIELD_WEIGHTS);
  const avgLength = Object.fromEntries(fields.map((field) => [field, 0]));
  const entries = list.map((doc) => {
    const tf = {};
    const lengths = {};
    for (const field of fields) {
      const tokens = tokenize(fieldText(doc, field));
      lengths[field] = tokens.length;
      avgLength[field] += tokens.length;
      const counts = new Map();
      for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1);
      tf[field] = counts;
    }
    const phrase = normalizeText(`${doc.name || ""} ${doc.slug || ""} ${doc.description || ""}`).toLowerCase();
    return { doc, tf, lengths, phrase };
  });
  for (const field of fields) avgLength[field] = entries.length ? avgLength[field] / entries.length || 1 : 1;

  const docFreq = new Map();
  for (const entry of entries) {
    const seen = new Set();
    for (const field of fields) for (const term of entry.tf[field].keys()) seen.add(term);
    for (const term of seen) docFreq.set(term, (docFreq.get(term) || 0) + 1);
  }
  const vocabulary = [...docFreq.keys()];
  return { entries, docFreq, vocabulary, avgLength, size: entries.length };
}

let cachedIndex = null;

function getIndex(docs) {
  const signature = docSignature(docs);
  if (cachedIndex && cachedIndex.signature === signature) return cachedIndex.index;
  const index = buildIndex(docs);
  cachedIndex = { signature, index };
  return index;
}

/* ------------------------------------------------------------------ query */

/**
 * Expand one query token into weighted index terms:
 * exact (1), RU→EN bridge, prefix and typo-tolerant matches.
 */
function expandToken(index, token, allowPrefix) {
  const out = new Map();
  const add = (term, weight) => {
    if (!index.docFreq.has(term)) return;
    if ((out.get(term) || 0) < weight) out.set(term, weight);
  };
  add(token, 1);
  for (const [key, targets] of Object.entries(RU_EN_BRIDGE)) {
    if (token === key || (token.length >= 4 && (token.startsWith(key) || key.startsWith(token)))) {
      for (const target of targets) {
        add(target, BRIDGE_FACTOR);
        for (const term of index.vocabulary) if (term.startsWith(target) && term !== target) add(term, BRIDGE_FACTOR * PREFIX_FACTOR);
      }
    }
  }
  const typos = allowedTypos(token);
  const candidates = [];
  for (const term of index.vocabulary) {
    if (term === token) continue;
    if (allowPrefix && token.length >= 2 && term.startsWith(token)) {
      candidates.push([term, PREFIX_FACTOR * (0.6 + 0.4 * (token.length / term.length))]);
      continue;
    }
    if (token.length >= 4 && term.length >= 4 && token.startsWith(term)) {
      candidates.push([term, PREFIX_FACTOR * 0.8]);
      continue;
    }
    if (typos > 0 && Math.abs(term.length - token.length) <= typos) {
      const distance = editDistance(token, term, typos);
      if (distance <= typos) candidates.push([term, FUZZY_FACTOR * (distance === 1 ? 1 : 0.7)]);
    }
  }
  candidates.sort((a, b) => b[1] - a[1]);
  for (const [term, weight] of candidates.slice(0, MAX_TERM_EXPANSIONS)) add(term, weight);
  return out;
}

function idf(index, term) {
  const df = index.docFreq.get(term) || 0;
  return Math.log(1 + (index.size - df + 0.5) / (df + 0.5));
}

function bm25Term(index, entry, term) {
  let weighted = 0;
  for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
    const tf = entry.tf[field].get(term);
    if (!tf) continue;
    const norm = 1 - BM25_B + BM25_B * (entry.lengths[field] / index.avgLength[field]);
    weighted += (weight * tf) / norm;
  }
  if (!weighted) return 0;
  return idf(index, term) * ((weighted * (BM25_K1 + 1)) / (weighted + BM25_K1));
}

/**
 * Rank documents for a query.
 * @param {object[]} docs See buildIndex.
 * @param {string} query
 * @param {{limit?: number, prefixLast?: boolean}} [options] `prefixLast` treats the last
 *   query word as still being typed (prefix match for any word is always on).
 * @returns {{id: string, score: number, matched: string[], coverage: number}[]} Only docs with score > 0.
 */
function searchDocs(docs, query, options = {}) {
  const list = Array.isArray(docs) ? docs : [];
  const queryTokens = [...new Set(tokenize(query))];
  if (!list.length || !queryTokens.length) return [];
  const index = getIndex(list);
  const expansions = queryTokens.map((token) => expandToken(index, token, true));
  const phrase = normalizeText(query).toLowerCase().trim();

  const results = [];
  for (const entry of index.entries) {
    let score = 0;
    let covered = 0;
    const matched = [];
    for (let q = 0; q < queryTokens.length; q += 1) {
      let best = 0;
      let bestTerm = "";
      for (const [term, factor] of expansions[q]) {
        const value = bm25Term(index, entry, term) * factor;
        if (value > best) {
          best = value;
          bestTerm = term;
        }
      }
      if (best > 0) {
        score += best;
        covered += 1;
        matched.push(bestTerm);
      }
    }
    if (!score) continue;
    const coverage = covered / queryTokens.length;
    score *= 0.4 + 0.6 * coverage * coverage;
    if (phrase.length >= 3 && entry.phrase.includes(phrase)) score *= 1.35;
    const slug = String(entry.doc.slug || "").toLowerCase();
    const compactQuery = phrase.replace(/\s+/g, "-");
    if (slug && (slug === compactQuery || String(entry.doc.name || "").toLowerCase() === phrase)) score *= 1.6;
    else if (slug && compactQuery.length >= 2 && slug.startsWith(compactQuery)) score *= 1.25;
    results.push({ id: entry.doc.id, score: Math.round(score * 1000) / 1000, matched, coverage });
  }
  results.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
  const limit = Number(options.limit);
  return Number.isFinite(limit) && limit > 0 ? results.slice(0, Math.floor(limit)) : results;
}

/** Turn a skills-store record into a search document. */
function skillDoc(skill, body) {
  const frontmatter = skill && skill.frontmatter && typeof skill.frontmatter === "object" ? skill.frontmatter : {};
  const metadata = frontmatter.metadata && typeof frontmatter.metadata === "object" ? frontmatter.metadata : {};
  const tags = [frontmatter.tags, frontmatter.keywords, metadata.tags, metadata.keywords, frontmatter.category]
    .flat()
    .filter((value) => typeof value === "string" && value.trim());
  return {
    id: String(skill.slug),
    slug: String(skill.slug),
    name: String(skill.name || skill.slug || ""),
    description: String(skill.description || ""),
    tags,
    body: typeof body === "string" ? body : "",
  };
}

module.exports = { searchDocs, skillDoc, tokenize, stem, editDistance };
