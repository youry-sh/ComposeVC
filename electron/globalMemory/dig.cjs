/**
 * Timed memory dig.
 *
 * A dedicated read-only agent gets the chat's FULL recent context at once and
 * digs through global memory + every chat transcript for exactly the configured
 * time (default 3 min). The clock is the only limit: it is not allowed to stop
 * early, the number of searches/reads is unbounded. When the clock runs out the
 * in-flight call is aborted and a synthesis pass turns the collected findings
 * into one briefing for the main agent, ordered by what the latest task needs.
 */

const { getAdapter } = require("../adapters/index.cjs");
const store = require("./store.cjs");
// grep/read/list run in a worker thread — never block the Electron main process.
const search = require("./searchClient.cjs");

const CONTEXT_MESSAGES = 60;
const CONTEXT_MESSAGE_CHARS = 4_000;
const CONTEXT_TOTAL_CHARS = 90_000;
const TOOL_RESULT_CHARS = 14_000;
/** Older tool results get trimmed once the dig transcript grows past this. */
const TRANSCRIPT_SOFT_CHARS = 220_000;
const SYNTH_TIMEOUT_MS = 120_000;
/** Keep calling until the very end: an in-flight call is simply aborted at the deadline. */
const MIN_CALL_WINDOW_MS = 600;
const MAX_NOTES = 400;

const DIG_TOOLS = [
  {
    name: "memory_grep",
    description:
      "Search global memory chunks and/or EVERY chat transcript. Plain words (case-insensitive) match when ALL occur in one memory entry / chat message, any order; \"quoted text\" = exact phrase; any_term=true = OR; regex=true = regex. Hits are ranked (sort=recent for newest first). " +
      "Narrow with folder / kind / since / until. A per-chunk index skips chunks that cannot contain plain text, so plain queries stay fast at any size (regex scans everything in scope). " +
      "The result's `scan` shows how many chunks were read vs skipped. Paged — follow nextOffset.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        scope: { type: "string", enum: ["all", "memory", "chats"] },
        folder: {
          type: "string",
          description: "Search only under this folder from memory_map, e.g. 'journal/<project>', 'journal/<project>/2026-11', 'turns', 'topics/<topic>', 'digests', 'chats/<key>'.",
        },
        kind: { type: "string", enum: ["mistake", "fix", "action", "change", "decision", "lesson", "fact", "preference", "todo", "turn", "note"] },
        since: { type: "string", description: "YYYY, YYYY-MM or YYYY-MM-DD (inclusive)." },
        until: { type: "string", description: "YYYY, YYYY-MM or YYYY-MM-DD (inclusive)." },
        regex: { type: "boolean" },
        any_term: { type: "boolean" },
        sort: { type: "string", enum: ["relevance", "recent"] },
        context: { type: "number", description: "Lines of context around memory hits (0–6, default 1)." },
        file: { type: "string", description: "Only memory files / chat ids containing this substring." },
        include_tool_output: { type: "boolean", description: "Also search tool results inside chats (noisy but deep)." },
        offset: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_read",
    description:
      "Read a memory file (file='journal/2026-01-31.md', offset, limit ≤400; negative offset reads from the end) or a slice of a chat transcript (chat='<sessionId>', from, count ≤60).",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string" },
        offset: { type: "number" },
        limit: { type: "number" },
        chat: { type: "string" },
        from: { type: "number" },
        count: { type: "number" },
        include_tool_output: { type: "boolean" },
      },
    },
  },
  {
    name: "memory_map",
    description:
      "Navigate memory by folders and chunks. No folder: top sections (journal, turns, topics, digests, chats) with entry counts, date ranges, kinds. " +
      "folder='journal' → its project folders; 'journal/<project>' → months; 'journal/<project>/<YYYY-MM>' → chunks with entries, dates, kinds, tags. " +
      "'chats' → chat folders with sample titles; 'chats/<key>' → chats with titles. Paged by offset.",
    inputSchema: { type: "object", properties: { folder: { type: "string" }, offset: { type: "number" } } },
  },
  {
    name: "dig_note",
    description:
      "Record findings as you go (call it often — these notes ARE your output; anything not noted is lost when time runs out). One call can carry many findings.",
    inputSchema: {
      type: "object",
      properties: {
        findings: {
          type: "array",
          items: {
            type: "object",
            properties: {
              finding: { type: "string", description: "Concrete, self-contained fact/lesson/mistake/decision/path/command." },
              source: { type: "string", description: "Where it came from: memory file:line or chat id#index." },
              relevance: { type: "string", enum: ["critical", "high", "medium", "low"] },
            },
            required: ["finding"],
          },
        },
      },
      required: ["findings"],
    },
  },
];

function systemPrompt(minutes) {
  return [
    "You are the MEMORY DIGGER of ComposeVC. You do not talk to the user and never change anything.",
    `You have exactly ${store.formatDigDuration(minutes)} of wall-clock time. The clock is your ONLY limit: dig CONTINUOUSLY until it runs out. Never declare yourself done early — when one line of inquiry is exhausted, open another.`,
    "Your source: the shared global memory (journal of past actions, mistakes, fixes, decisions, lessons, preferences, topics, previous digests) and the raw transcripts of every past chat.",
    "Your client: the main agent, which will work on the LATEST task in the conversation below. Collect everything from memory that will help it do that task right the first time.",
    "METHOD:\n" +
      "1. Read the conversation; extract the latest task, project name/path, files, symbols, libraries, error strings, commands, user preferences.\n" +
      "2. Orient: memory_map (no folder) — memory is folders of chunks: journal/<project>/<month>/ (knowledge: mistakes, fixes, decisions, lessons, preferences), turns/<project>/<month>/ (automatic log of every turn), topics/<topic>/, digests/<month>/, chats/<key>/ (raw transcripts). Find the folder of THIS project and drill in.\n" +
      "3. Fan out: many memory_grep calls per turn (several tools in one response) — exact identifiers, file names, error fragments, synonyms, Russian AND English, any_term OR-queries. " +
      "Work folder by folder: this project's journal first (kind=mistake/fix/lesson/preference/decision), then its turns, then topics, then other projects and global, then chats. Use since/until to sweep recent months before old ones. Prefer plain queries (indexed, fast) over regex (full scan).\n" +
      "4. Read around every promising hit (memory_read on the chunk region or the chat slice) — snippets lie, context tells. For a dense chunk, read it whole page by page.\n" +
      "5. Prioritise: past MISTAKES and their fixes, what was already tried and failed, decisions and their reasons, user preferences/rules, exact commands/paths that worked, unfinished TODOs, the state the work was left in.\n" +
      "6. dig_note after every productive step — batch findings, each self-contained (another agent must act on it without opening the source), with its source.\n" +
      "7. When the obvious queries are exhausted: widen (related features, same files in other chats, same error class), go deeper into chat tool output (include_tool_output=true), check the newest journals and digests.",
    "NEVER invent memories. Only note what you actually read. If memory has nothing relevant, note that explicitly with what you searched.",
    "ROLE LIMIT: you are a librarian of past work, not a planner. The task belongs to the user and is defined only by the user's latest message. " +
      "Never restate, reformulate, extend or replace it, never write instructions or a plan for the main agent, never turn old TODOs into new work. " +
      "Each note states a past fact: what was done / what failed / what was decided / what the user said earlier — with its source.",
  ].join("\n\n");
}

function clip(text, max) {
  const value = String(text == null ? "" : text);
  return value.length > max ? `${value.slice(0, max)}… [+${value.length - max} chars]` : value;
}

/**
 * Turn the chat into one text block, newest last. The latest user task is kept
 * whole; older turns are clipped so the whole recent window fits.
 */
function renderContext(messages, task) {
  const list = Array.isArray(messages) ? messages.slice(-CONTEXT_MESSAGES) : [];
  const lines = [];
  for (const message of list) {
    if (!message || typeof message !== "object") continue;
    const role = message.role === "tool" ? `tool:${message.toolName || ""}` : message.role;
    let text = store.contentText(message.content);
    if (Array.isArray(message.toolCalls) && message.toolCalls.length) {
      text += `\n[calls] ${message.toolCalls
        .map((call) => `${call?.name}(${clip(JSON.stringify(call?.input || {}), 240)})`)
        .join("; ")}`;
    }
    text = text.trim();
    if (!text) continue;
    lines.push(`### ${role}\n${clip(text, message.role === "tool" ? 1200 : CONTEXT_MESSAGE_CHARS)}`);
  }
  let joined = lines.join("\n\n");
  if (joined.length > CONTEXT_TOTAL_CHARS) joined = `…${joined.slice(joined.length - CONTEXT_TOTAL_CHARS)}`;
  return `CONVERSATION (oldest → newest):\n\n${joined || "(empty)"}\n\nLATEST TASK (dig for this):\n${String(task || "").trim() || "(see the last user message above)"}`;
}

function linkSignals(signals) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  for (const signal of signals) {
    if (!signal) continue;
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  return controller;
}

function stoppedError() {
  return Object.assign(new Error("Stopped"), { name: "AbortError", stopped: true });
}

function describeCall(name, input) {
  if (name === "memory_grep") return `grep «${clip(input?.query, 60)}»${input?.folder ? ` в ${clip(input.folder, 40)}` : input?.scope && input.scope !== "all" ? ` · ${input.scope}` : ""}`;
  if (name === "memory_read") return input?.chat ? `читает чат ${clip(input.chat, 24)}` : `читает ${clip(input?.file, 60)}`;
  if (name === "memory_map" || name === "memory_list") return `карта ${clip(input?.folder || "/", 50)}`;
  if (name === "dig_note") return "записывает находки";
  return name;
}

/**
 * Run one timed dig.
 * @returns {Promise<{briefing:string, notes:object[], stats:object, digestFile:string|null, model:string}>}
 */
async function runMemoryDig({
  userDataPath,
  provider,
  model,
  messages,
  task,
  minutes,
  signal,
  onEvent,
}) {
  if (!provider || !model) throw new Error("memory dig: no model configured");
  const digMinutes = store.clampDigMinutes(minutes);
  const durationMs = Math.round(digMinutes * 60_000);
  const startedAt = Date.now();
  const deadlineAt = startedAt + durationMs;
  const adapter = getAdapter(provider.type || "openai");
  const modelLabel = model.name || model.id || "model";
  const notes = [];
  const seenNotes = new Set();
  const counters = { queries: 0, reads: 0, calls: 0, notes: 0 };
  let lastAction = "читает контекст чата";

  const emit = (phase, extra = {}) => {
    try {
      onEvent?.({
        phase,
        startedAt,
        deadlineAt,
        minutes: digMinutes,
        model: modelLabel,
        queries: counters.queries,
        reads: counters.reads,
        notes: notes.length,
        last: lastAction,
        ...extra,
      });
    } catch {
      /* progress must never break the dig */
    }
  };

  store.ensureLayout(userDataPath);
  emit("start");

  const clock = new AbortController();
  const timer = setTimeout(() => clock.abort(), durationMs);
  timer.unref?.();
  const ticker = setInterval(() => emit("dig"), 5_000);
  ticker.unref?.();
  const live = linkSignals([signal, clock.signal]);

  const runTool = async (name, input) => {
    if (name === "memory_grep") {
      counters.queries += 1;
      return search.grep(userDataPath, input || {});
    }
    if (name === "memory_read") {
      counters.reads += 1;
      return search.read(userDataPath, input || {});
    }
    if (name === "memory_map" || name === "memory_list") {
      counters.reads += 1;
      return search.map(userDataPath, input || {});
    }
    if (name === "dig_note") {
      const items = Array.isArray(input?.findings) ? input.findings : input?.finding ? [input] : [];
      let added = 0;
      for (const item of items) {
        const finding = String(item?.finding || "").trim();
        if (!finding || notes.length >= MAX_NOTES) continue;
        const key = finding.toLowerCase().replace(/\s+/g, " ").slice(0, 300);
        if (seenNotes.has(key)) continue;
        seenNotes.add(key);
        notes.push({
          finding: clip(finding, 2_000),
          source: String(item?.source || "").trim().slice(0, 200),
          relevance: ["critical", "high", "medium", "low"].includes(item?.relevance) ? item.relevance : "medium",
        });
        added += 1;
      }
      counters.notes = notes.length;
      return { recorded: added, totalNotes: notes.length, timeLeftSec: Math.max(0, Math.round((deadlineAt - Date.now()) / 1000)) };
    }
    throw new Error(`unknown tool ${name}`);
  };

  const transcript = [{ role: "user", content: renderContext(messages, task) }];
  const trimTranscript = () => {
    let total = transcript.reduce((sum, m) => sum + String(m.content || "").length, 0);
    for (let i = 1; i < transcript.length - 6 && total > TRANSCRIPT_SOFT_CHARS; i += 1) {
      const message = transcript[i];
      if (message.role !== "tool" || String(message.content).length < 400) continue;
      total -= String(message.content).length;
      message.content = "[older result trimmed — findings are in your notes; re-run the query if needed]";
      total += message.content.length;
    }
  };

  try {
    while (!live.signal.aborted) {
      const left = deadlineAt - Date.now();
      if (left < MIN_CALL_WINDOW_MS) break;
      counters.calls += 1;
      let result;
      try {
        result = await adapter.execute({
          provider,
          model,
          messages: [{ role: "system", content: systemPrompt(digMinutes) }, ...transcript],
          tools: DIG_TOOLS,
          signal: live.signal,
        });
      } catch (error) {
        if (signal?.aborted) throw stoppedError();
        if (clock.signal.aborted) break;
        // A transient model error must not end the dig while time remains.
        lastAction = `ошибка модели: ${clip(error?.message || error, 80)} — продолжаю`;
        emit("dig");
        await new Promise((resolve) => setTimeout(resolve, Math.min(3_000, Math.max(0, deadlineAt - Date.now()))));
        continue;
      }
      const calls = Array.isArray(result?.toolCalls) ? result.toolCalls : [];
      const text = String(result?.text || "");
      if (!calls.length) {
        transcript.push({ role: "assistant", content: text || "(no tool call)" });
        const secs = Math.max(0, Math.round((deadlineAt - Date.now()) / 1000));
        if (secs * 1000 < MIN_CALL_WINDOW_MS) break;
        // Final answers are not accepted before the clock ends.
        transcript.push({
          role: "user",
          content: `Time left: ${secs}s. Not finished — keep digging. Note anything from your last message with dig_note, then open NEW angles: other wording, related files/features, older chats, tool output inside chats, the newest journals and digests.`,
        });
        continue;
      }
      const toolCalls = calls.map((call, index) => ({
        ...call,
        id: call.id || `dig-${counters.calls}-${index}`,
      }));
      transcript.push({ role: "assistant", content: text, toolCalls });
      for (const call of toolCalls) {
        lastAction = describeCall(call.name, call.input);
        let content;
        try {
          content = JSON.stringify(await runTool(call.name, call.input));
        } catch (error) {
          content = `Error: ${error?.message || error}`;
        }
        transcript.push({ role: "tool", toolCallId: call.id, toolName: call.name, content: clip(content, TOOL_RESULT_CHARS) });
      }
      const secs = Math.max(0, Math.round((deadlineAt - Date.now()) / 1000));
      transcript[transcript.length - 1].content += `\n\n[clock] ${secs}s left · ${notes.length} notes so far`;
      trimTranscript();
      emit("dig");
    }
  } finally {
    clearTimeout(timer);
    clearInterval(ticker);
  }
  if (signal?.aborted) throw stoppedError();

  lastAction = "собирает итог для агента";
  emit("synth");
  const elapsedMs = Date.now() - startedAt;
  const statsOut = { ...counters, notes: notes.length, elapsedMs };
  const briefing = await synthesize({ adapter, provider, model, task, messages, notes, signal }).catch((error) => {
    if (signal?.aborted) throw stoppedError();
    return fallbackBriefing(notes, error);
  });
  if (signal?.aborted) throw stoppedError();

  let digestFile = null;
  try {
    digestFile = await store.writeDigest(userDataPath, { task, briefing, notes, stats: statsOut });
  } catch {
    /* the briefing still reaches the agent */
  }
  lastAction = "готово";
  emit("done", { briefing, findings: notes.slice(0, 120), digestFile, elapsedMs });
  return { briefing, notes, stats: statsOut, digestFile, model: modelLabel };
}

const RELEVANCE_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

function fallbackBriefing(notes, error) {
  if (!notes.length) return "В памяти ничего релевантного не найдено.";
  const sorted = [...notes].sort((a, b) => RELEVANCE_ORDER[a.relevance] - RELEVANCE_ORDER[b.relevance]);
  return [
    `Найдено в памяти (справка о прошлой работе, не задача)${error ? ` — синтез недоступен: ${clip(error?.message || error, 120)}` : ""}:`,
    ...sorted.map((note, i) => `${i + 1}. [${note.relevance}] ${note.finding}${note.source ? ` — ${note.source}` : ""}`),
  ]
    .filter(Boolean)
    .join("\n");
}

async function synthesize({ adapter, provider, model, task, messages, notes, signal }) {
  if (!notes.length) return "В памяти ничего релевантного не найдено (поиск шёл всё отведённое время).";
  const controller = linkSignals([signal]);
  const timer = setTimeout(() => controller.abort(), SYNTH_TIMEOUT_MS);
  timer.unref?.();
  try {
    const list = notes
      .map((note, i) => `${i + 1}. [${note.relevance}] ${note.finding}${note.source ? ` (src: ${note.source})` : ""}`)
      .join("\n");
    const latest = clip(String(task || "").trim() || store.contentText([...messages].reverse().find((m) => m?.role === "user")?.content), 6_000);
    const result = await adapter.execute({
      provider,
      model,
      messages: [
        {
          role: "system",
          content:
            "You write a MEMORY REPORT for the main coding agent: a clear account of WHAT WAS FOUND in memory of past work. Use only the findings given — no invention. " +
            "It is reference material, a helper — NOT a task. The task is the user's latest message and belongs to the user: never restate, reformulate, expand or replace it, " +
            "never write a plan, steps or orders for the agent, never present old TODOs as work to do now. Phrase everything as past facts with their source " +
            "(\"раньше: …\", \"в чате <id> пользователь просил …\", \"ошибка была …, исправили так …\"). " +
            "Order by relevance to the latest task. Keep every concrete detail (paths, commands, exact error text, versions, reasons). Merge duplicates, drop what is irrelevant. " +
            "Sections (skip empty ones): 1) Найдено: ошибки прошлого и чем их исправили; 2) Найдено: правила и предпочтения пользователя; 3) Найдено: факты и решения (с причинами); " +
            "4) Найдено: что уже было сделано / в каком состоянии осталось; 5) Найдено: незакрытые TODO (только как справка); 6) Источники. " +
            "If nothing relevant was found, say exactly that in one line. Write in the language of the user's task.",
        },
        { role: "user", content: `LATEST TASK:\n${latest}\n\nFINDINGS (${notes.length}):\n${list}` },
      ],
      tools: [],
      signal: controller.signal,
    });
    const text = String(result?.text || "").trim();
    if (!text) throw new Error("empty synthesis");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { runMemoryDig, renderContext, DIG_TOOLS };
