const { fs } = require("./00-requires.cjs");
const { rootOf, KINDS, MAX_LINE_CHARS, CHAT_SNIPPET_RADIUS, GREP_PAGE } = require("./root-folder.cjs");
const { oneLine } = require("./normalize-settings.cjs");
const { queryGroups, bloomMayContain } = require("./write-digest.cjs");
const { chunkIndex, ENTRY_HEAD_RE } = require("./entry-head-re.cjs");
const { normFolder, memoryFiles, chatFiles, messageText } = require("./walk-files.cjs");
const { buildMatcher, dateBound, inRange, readJsonSafe, snippetAround, chatIndex, loadChat } = require("./read-json-safe.cjs");

/** Knowledge outranks the bulk turn log; durable kinds outrank routine ones. */
const SECTION_WEIGHT = { journal: 3, topics: 3, digests: 2, turns: 1 };
const KIND_WEIGHT = { mistake: 2, fix: 2, lesson: 2, preference: 2, decision: 2, fact: 1, todo: 1 };
/** One chat must not flood the page: at most this many message hits per chat. */
const HITS_PER_CHAT = 4;
/** Matching lines shown per memory entry. */
const LINES_PER_ENTRY = 3;

/** 0..2 bonus, halving roughly every month. */
function recency(at) {
  const t = typeof at === "number" ? at : Date.parse(String(at || "").replace(" ", "T"));
  if (!Number.isFinite(t)) return 0;
  const days = Math.max(0, (Date.now() - t) / 86_400_000);
  return 2 * Math.exp(-days / 45);
}

const timeOf = (hit) => {
  const raw = hit.source === "memory" ? hit.at : hit.updatedAt;
  const t = typeof raw === "number" ? raw : Date.parse(String(raw || "").replace(" ", "T"));
  return Number.isFinite(t) ? t : 0;
};

/**
 * grep across memory chunks and/or every chat transcript.
 * Filters (folder, kind, since/until) and the Bloom index decide WHICH chunks
 * are read; nothing limits how many chunks are searched.
 *
 * A plain query matches when ALL its words occur in the same memory entry or
 * chat message (any order); "quoted text" is an exact phrase; any_term=true is
 * OR; regex=true is a regex. Memory hits are whole entries (title + matching
 * lines), chat hits are messages. Results are ranked (sort=relevance, default)
 * or newest first (sort=recent), then paged.
 */
function grep(userDataPath, input = {}) {
  const root = rootOf(userDataPath);
  const scope = ["memory", "chats", "all"].includes(input.scope) ? input.scope : "all";
  const query = input.query ?? input.pattern;
  const regex = input.regex === true;
  const anyTerm = input.any_term === true;
  const matcher = buildMatcher({ query, regex, ignoreCase: input.ignore_case !== false, anyTerm });
  const groups = queryGroups(query, { regex, anyTerm });
  const coverage = (text) => (matcher.terms > 1 ? matcher.count(text) / matcher.terms : 1);
  const context = Math.min(6, Math.max(0, Number.isFinite(Number(input.context)) ? Math.floor(Number(input.context)) : 1));
  const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
  const sort = input.sort === "recent" ? "recent" : "relevance";
  const fileFilter = typeof input.file === "string" && input.file.trim() ? input.file.trim().toLowerCase() : "";
  const folder = normFolder(input.folder);
  const kind = KINDS.includes(String(input.kind || "").toLowerCase()) ? String(input.kind).toLowerCase() : "";
  const since = dateBound(input.since, false);
  const until = dateBound(input.until, true);
  const withTools = input.include_tool_output === true;
  const hits = [];
  const scan = { chunksTotal: 0, chunksSkippedByFilter: 0, chunksSkippedByIndex: 0, chunksRead: 0, chatsTotal: 0, chatsSkippedByIndex: 0, chatsRead: 0 };

  const memoryFolder = folder && !folder.startsWith("chats") ? folder : "";
  if (scope !== "chats" && !folder.startsWith("chats")) {
    for (const item of memoryFiles(userDataPath, memoryFolder)) {
      scan.chunksTotal += 1;
      if (fileFilter && !item.rel.toLowerCase().includes(fileFilter)) {
        scan.chunksSkippedByFilter += 1;
        continue;
      }
      const index = chunkIndex(root, item);
      if (kind && !(index.meta.kinds && index.meta.kinds[kind])) {
        scan.chunksSkippedByFilter += 1;
        continue;
      }
      if (!inRange(index.meta.first, index.meta.last, since, until)) {
        scan.chunksSkippedByFilter += 1;
        continue;
      }
      if (!bloomMayContain(index.bloom, groups, anyTerm)) {
        scan.chunksSkippedByIndex += 1;
        continue;
      }
      scan.chunksRead += 1;
      let lines;
      try {
        lines = fs.readFileSync(item.file, "utf8").split(/\r?\n/);
      } catch {
        continue;
      }
      // Split the chunk into entries at their "## date time · KIND · title" heads;
      // a file without heads (e.g. a digest) is one entry.
      const heads = [];
      for (let i = 0; i < lines.length; i += 1) if (ENTRY_HEAD_RE.test(lines[i])) heads.push(i);
      const spans = heads.length ? heads.map((h, k) => [h, k + 1 < heads.length ? heads[k + 1] : lines.length]) : [[0, lines.length]];
      const sectionWeight = SECTION_WEIGHT[item.rel.split("/")[0]] ?? 1;
      for (const [start, end] of spans) {
        const head = lines[start].match(ENTRY_HEAD_RE);
        const entryKind = head ? head[3].toLowerCase() : "";
        const entryAt = head ? `${head[1]} ${head[2]}` : "";
        if (kind && entryKind !== kind) continue;
        if ((since || until) && entryAt && !inRange(entryAt, entryAt, since, until)) continue;
        const entryText = lines.slice(start, end).join("\n");
        if (!matcher(entryText)) continue;
        const title = head
          ? oneLine(lines[start].slice(head[0].length), 200)
          : oneLine(String(lines[start] || "").replace(/^#+\s*/, ""), 200);
        const blocks = [];
        let shownTo = -1;
        for (let i = head ? start + 1 : start; i < end && blocks.length < LINES_PER_ENTRY; i += 1) {
          if (i <= shownTo || !matcher.loose(lines[i])) continue;
          const from = Math.max(head ? start + 1 : start, i - context, shownTo + 1);
          const to = Math.min(end - 1, i + context);
          const block = [];
          for (let j = from; j <= to; j += 1) block.push(`${j + 1}${j === i ? ":" : "-"} ${oneLine(lines[j], MAX_LINE_CHARS)}`);
          blocks.push(block.join("\n"));
          shownTo = to;
        }
        hits.push({
          source: "memory",
          file: item.rel,
          line: start + 1,
          at: entryAt || null,
          kind: entryKind || null,
          title,
          text: blocks.join("\n…\n"),
          score: sectionWeight + (KIND_WEIGHT[entryKind] ?? 0) + recency(entryAt) + coverage(entryText) + (matcher.loose(title) ? 1 : 0),
        });
      }
    }
  }

  const chatFolder = folder.startsWith("chats") ? folder.split("/")[1] || "" : "";
  if (scope !== "memory" && (!folder || folder.startsWith("chats")) && !kind) {
    for (const item of chatFiles(userDataPath, chatFolder)) {
      scan.chatsTotal += 1;
      if (fileFilter && !item.sessionId.toLowerCase().includes(fileFilter)) continue;
      let perChat = 0;
      const pushChat = (hit, text) => {
        if (perChat >= HITS_PER_CHAT) return;
        perChat += 1;
        hits.push({ ...hit, score: 1 + recency(hit.updatedAt) + coverage(text) + (hit.role === "title" ? 1 : 0) });
      };
      if (withTools) {
        // Deep mode reads tool output too — not covered by the index, parsed fresh.
        scan.chatsRead += 1;
        const session = readJsonSafe(item.file);
        const messages = Array.isArray(session?.messages) ? session.messages : [];
        if (!inRange(null, String(session?.updatedAt || "").slice(0, 10) || null, since, until)) continue;
        const title = oneLine(session?.title || "", 120);
        for (let i = 0; i < messages.length && perChat < HITS_PER_CHAT; i += 1) {
          const text = messageText(messages[i], true);
          if (!text || !matcher(text)) continue;
          pushChat(
            {
              source: "chat",
              chat: item.sessionId,
              folder: `chats/${item.project}`,
              title,
              index: i,
              role: messages[i].role === "tool" ? `tool:${messages[i].toolName || ""}` : messages[i].role,
              updatedAt: session?.updatedAt || null,
              text: snippetAround(text, matcher.loose, CHAT_SNIPPET_RADIUS),
            },
            text
          );
        }
        continue;
      }
      const index = chatIndex(userDataPath, item);
      if (!inRange(null, index.meta.last, since, until)) continue;
      if (!bloomMayContain(index.bloom, groups, anyTerm)) {
        scan.chatsSkippedByIndex += 1;
        continue;
      }
      scan.chatsRead += 1;
      const chat = loadChat(item);
      if (chat.title && matcher(chat.title)) {
        pushChat({ source: "chat", chat: item.sessionId, folder: `chats/${item.project}`, title: chat.title, index: -1, role: "title", updatedAt: chat.updatedAt, text: chat.title }, chat.title);
      }
      for (let i = 0; i < chat.texts.length && perChat < HITS_PER_CHAT; i += 1) {
        const text = chat.texts[i];
        if (!text || !matcher(text)) continue;
        pushChat(
          {
            source: "chat",
            chat: item.sessionId,
            folder: `chats/${item.project}`,
            title: chat.title,
            index: i,
            role: chat.roles[i],
            updatedAt: chat.updatedAt,
            text: snippetAround(text, matcher.loose, CHAT_SNIPPET_RADIUS),
          },
          text
        );
      }
    }
  }

  hits.sort(sort === "recent" ? (a, b) => timeOf(b) - timeOf(a) : (a, b) => b.score - a.score || timeOf(b) - timeOf(a));
  const page = hits.slice(offset, offset + GREP_PAGE).map((hit) => ({ ...hit, score: Math.round(hit.score * 100) / 100 }));
  return {
    scope,
    query: String(query ?? ""),
    sort,
    filters: { folder: folder || null, kind: kind || null, since: input.since || null, until: input.until || null },
    scan,
    totalHits: hits.length,
    offset,
    returned: page.length,
    nextOffset: offset + page.length < hits.length ? offset + page.length : null,
    hits: page,
  };
}
module.exports = { grep };
