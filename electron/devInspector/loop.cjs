/**
 * Dev Inspector — the mini agent loop.
 *
 * There is NO step limit: the agent keeps working until it actually applies an
 * edit, answers with a reason it cannot, is stopped by the user, or is detected
 * as stalled (same batch of calls repeated with zero changes). Discovery is
 * bounded structurally instead — the candidate files come to the model as ready
 * excerpts, and after a few reads the read tools are removed so only edit /
 * create / delete remain.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { getAdapter } = require("../adapters/index.cjs");
const { modelSupportsImages } = require("../adapters/contentParts.cjs");
const { runTool } = require("./files.cjs");

/** Круги подряд без единого результата — только детектор застоя, не лимит шагов. */
const STALL_LIMIT = 5;
const MAX_TOOL_TEXT = 12_000;
const MAX_SKILL_CHARS = 8_000;
const MAX_SKILLS_TOTAL = 24_000;
const MAX_HISTORY_MESSAGES = 8;
/** Ready-to-edit excerpts handed to the model, so it rarely needs read_file. */
const MAX_EXCERPTS = 2;
const EXCERPT_LINES = 34;
const EXCERPT_CHARS = 3200;

const TOOL_SCHEMAS = [
  {
    name: "read_file",
    description:
      "Read a project file (max 400 lines per call, 1-indexed offsets). Use it to see the exact text before editing.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the project root." },
        offset: { type: "number", description: "1-indexed first line (optional)." },
        limit: { type: "number", description: "How many lines to return (max 400)." },
      },
      required: ["path"],
    },
  },
  {
    name: "list_dir",
    description:
      "List files and folders of one project directory (non-recursive). Use it instead of guessing file names.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory path relative to the project root ('.' = root)." },
      },
      required: ["path"],
    },
  },
  {
    name: "edit_file",
    description:
      "Replace an exact snippet in an existing file. old_string must be unique unless replace_all is true.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the project root." },
        old_string: { type: "string", description: "Exact existing text, copied from read_file." },
        new_string: { type: "string", description: "Replacement text." },
        replace_all: { type: "boolean", description: "Replace every occurrence." },
      },
      required: ["path", "old_string", "new_string"],
    },
  },
  {
    name: "create_file",
    description: "Create a new file. Fails when the path already exists.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the project root." },
        content: { type: "string", description: "Full file content." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "delete_file",
    description: "Delete one file from the project.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path relative to the project root." },
      },
      required: ["path"],
    },
  },
];

const IDE_RULES = [
  "Ты — Dev Inspector, встроенный микрo-агент IDE ComposeVC.",
  "Пользователь кликнул по элементу интерфейса и просит изменить именно его.",
  "Твои инструменты — штатные инструменты IDE: read_file, list_dir, edit_file, create_file, delete_file. Пути указывай относительно корня проекта (он ниже), без угадывания.",
  "",
  "Правила:",
  "1. Опирайся на контекст элемента: стили, CSS-правила, файлы-кандидаты и фрагменты кода уже приложены. Читай столько, сколько нужно, чтобы сделать работу правильно.",
  "2. РАБОТАЙ ДО КОНЦА, а не до первой правки. Если запрос требует нескольких файлов, нескольких мест или нескольких шагов — сделай их все. Не заканчивай, пока всё, что попросили, реально не сделано.",
  "3. Если файла нет (file not found) — НЕ угадывай другой путь: открой list_dir у нужной папки или возьми путь из списка кандидатов/подсказки в ошибке.",
  "4. Правь через edit_file (old_string — точный текст из файла), создавай через create_file, удаляй через delete_file.",
  "5. Соблюдай стиль проекта: токены темы (--bg, --surface, --panel-header-bg, --input-bg, --border, --border-strong, --ink-*, --accent), var(--terminal-font) для служебного текста, плотные контролы 26–34px, радиусы 1–2px, lucide-иконки. Без градиентов, стекла, эмодзи и «карточек» на весь экран.",
  "6. Не трогай package.json, lock-файлы, конфиги сборки и посторонние файлы без прямой просьбы.",
  "7. Никаких тестов, сборок, линтеров и проверок типов: синтаксис каждой правки рантайм проверяет сам и откатывает битую правку.",
  "8. Заканчивай короткой фразой по-русски в прошедшем времени («Готово: …») — но только когда работа действительно завершена. Без markdown, списков и кода.",
  "9. Если правка физически невозможна — одна короткая фраза с причиной.",
];

const WEB_RULES = [
  "Ты — dev-ai, встроенный в Web Engine IDE ComposeVC.",
  "Пользователь открыл свой сайт в Web Engine, кликнул по элементу страницы и просит изменить именно его.",
  "Ниже дан путь проекта сайта, вычисленные стили элемента, сработавшие CSS-правила и файлы-кандидаты.",
  "Твои инструменты — штатные инструменты IDE: read_file, list_dir, edit_file, create_file, delete_file. Пути указывай относительно корня проекта сайта.",
  "",
  "Правила:",
  "1. Правь проект САЙТА по указанному пути, а не IDE. Стили, CSS-правила, кандидаты и фрагменты их кода уже приложены; читай столько, сколько нужно, чтобы сделать правильно.",
  "2. РАБОТАЙ ДО КОНЦА, а не до первой правки. Если запрос требует нескольких файлов, мест или шагов — сделай их все. Не заканчивай, пока всё, что попросили, реально не сделано.",
  "3. Если файла нет (file not found) — НЕ угадывай другой путь: открой list_dir у нужной папки или возьми путь из списка кандидатов/подсказки в ошибке.",
  "4. Правь через edit_file (old_string — точный текст из файла), создавай через create_file, удаляй через delete_file.",
  "5. Сохраняй стиль и стек сайта: те же переменные/CSS-подход, что уже используются в проекте (CSS-классы, Tailwind, CSS-модули, styled-components — что там есть). Не навязывай стиль IDE и не переписывай архитектуру.",
  "6. Не трогай package.json, lock-файлы, конфиги сборки и посторонние файлы без прямой просьбы.",
  "7. Никаких тестов, сборок, линтеров и проверок типов: синтаксис каждой правки рантайм проверяет сам и откатывает битую правку.",
  "8. Заканчивай короткой фразой по-русски в прошедшем времени («Готово: …») — но только когда работа действительно завершена. Без markdown, списков и кода.",
  "9. Если правка физически невозможна — одна короткая фраза с причиной.",
];

const READ_ONLY_TOOLS = new Set(["read_file", "list_dir"]);

/**
 * Snippets of the candidate files around the matched lines. The model gets the
 * exact text it would otherwise spend 2–4 read_file steps collecting — this is
 * what makes the run finish with an edit instead of a pile of reads.
 */
async function collectExcerpts(root, hits) {
  const out = [];
  const seen = new Set();
  for (const hit of Array.isArray(hits) ? hits : []) {
    const file = typeof hit?.file === "string" ? hit.file : "";
    if (!file || seen.has(file)) continue;
    seen.add(file);
    if (out.length >= MAX_EXCERPTS) break;
    try {
      const abs = path.resolve(root, file);
      const stat = await fs.promises.stat(abs);
      if (!stat.isFile() || stat.size > 800_000) continue;
      const raw = await fs.promises.readFile(abs, "utf8");
      const lines = raw.split(/\r?\n/);
      const center = Math.max(0, (Number(hit.line) || 1) - 1);
      const from = Math.max(0, center - 16);
      const to = Math.min(lines.length, from + EXCERPT_LINES);
      const body = lines
        .slice(from, to)
        .map((line, index) => `${from + index + 1}\t${line}`)
        .join("\n")
        .slice(0, EXCERPT_CHARS);
      out.push(`### ${file} — строки ${from + 1}–${to}\n${body}`);
    } catch {
      /* unreadable candidate is simply skipped */
    }
  }
  return out;
}

function buildSystemPrompt(target) {
  return (target === "web" ? WEB_RULES : IDE_RULES).join("\n");
}

function buildSkillsBlock(skills) {
  const list = Array.isArray(skills) ? skills : [];
  const blocks = [];
  let total = 0;
  for (const skill of list) {
    const slug = typeof skill?.slug === "string" ? skill.slug.trim() : "";
    const body = typeof skill?.body === "string" ? skill.body.trim() : "";
    if (!body) continue;
    const trimmed = body.slice(0, MAX_SKILL_CHARS);
    if (total + trimmed.length > MAX_SKILLS_TOTAL) break;
    total += trimmed.length;
    blocks.push(`## Skill: ${skill.name || slug || "skill"}\n${trimmed}`);
  }
  if (!blocks.length) return "";
  return `\n\nПользователь подключил к этому запросу скиллы — следуй им:\n\n${blocks.join("\n\n")}`;
}

function clip(value, max) {
  const text = typeof value === "string" ? value : String(value ?? "");
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n[обрезано ${text.length - max} символов]`;
}

function styleLines(computed) {
  if (!computed || typeof computed !== "object") return "";
  const keys = Object.keys(computed).slice(0, 32);
  return keys
    .filter((key) => {
      const value = computed[key];
      return value && value !== "none" && value !== "normal" && value !== "auto" && value !== "0px";
    })
    .map((key) => `${key}: ${clip(computed[key], 160)}`)
    .join("; ");
}

function describeElement(element) {
  const el = element && typeof element === "object" ? element : {};
  const lines = [];
  const projectLabel = el.rootLabel || "";
  const projectPath = el.root || "";
  lines.push(
    `Проект: ${projectLabel}${projectPath ? ` (${projectPath})` : ""}`.trim() || "Проект: —"
  );
  if (el.pageUrl) lines.push(`Страница сайта: ${el.pageUrl}`);
  lines.push(`Селектор: ${el.selector || "—"}`);
  lines.push(
    `Элемент: <${el.tag || "?"}${el.id ? ` id="${el.id}"` : ""}${
      Array.isArray(el.classes) && el.classes.length ? ` class="${el.classes.join(" ")}"` : ""
    }>`
  );
  if (el.componentChain?.length) lines.push(`React-цепочка: ${el.componentChain.join(" ← ")}`);
  if (el.role) lines.push(`role="${el.role}"`);
  if (el.text) lines.push(`Текст: ${clip(el.text, 200)}`);
  if (el.ancestors?.length) lines.push(`Родители: ${el.ancestors.join(" › ")}`);
  const attrs = el.attributes && typeof el.attributes === "object" ? el.attributes : {};
  const attrLine = Object.keys(attrs)
    .slice(0, 14)
    .map((key) => `${key}="${clip(attrs[key], 80)}"`)
    .join(" ");
  if (attrLine) lines.push(`Атрибуты: ${attrLine}`);
  const styles = styleLines(el.computed);
  if (styles) lines.push(`Вычисленные стили: ${styles}`);
  if (Array.isArray(el.cssRules) && el.cssRules.length) {
    lines.push("", "Найденные CSS-правила:");
    for (const rule of el.cssRules.slice(0, 14)) {
      const source = rule.href ? ` (${rule.href})` : "";
      lines.push(`${rule.selector}${source} { ${clip(rule.css, 400)} }`);
    }
  }
  if (Array.isArray(el.sourceHits) && el.sourceHits.length) {
    lines.push("", "Кандидаты в исходниках:");
    for (const hit of el.sourceHits.slice(0, 18)) {
      lines.push(`${hit.file}:${hit.line} — ${clip(hit.preview, 160)}`);
    }
  }
  if (el.html) lines.push("", "HTML фрагмента:", clip(el.html, 1200));
  return lines.join("\n");
}

function resolveModel(config, requestedId) {
  const models = Array.isArray(config?.models) ? config.models : [];
  if (!models.length) {
    throw new Error("В настройках нет ни одной модели — добавьте провайдера и модель.");
  }
  const lookup = (value) => {
    const id = typeof value === "string" ? value.trim() : "";
    if (!id) return null;
    return models.find((model) => model.id === id || model.name === id) || null;
  };
  const chosen = lookup(requestedId) || lookup(config.selectedModelId) || models[0];
  const provider = (config.providers || []).find((item) => item.id === chosen.providerId);
  if (!provider) throw new Error(`Провайдер для модели «${chosen.name || chosen.id}» не найден.`);
  if (!provider.apiKey) throw new Error(`Пустой API-ключ у провайдера ${provider.name || provider.id}.`);
  return { model: chosen, provider };
}

function summarizeSteps(steps) {
  if (!steps.length) return "";
  const edited = steps.filter((step) => step.ok && (step.name === "edit_file" || step.name === "create_file"));
  if (edited.length) {
    const files = [...new Set(edited.map((step) => step.path))];
    return `Готово: обновил ${files.slice(0, 2).join(", ")}${files.length > 2 ? " и ещё" : ""}.`;
  }
  const removed = steps.filter((step) => step.ok && step.name === "delete_file");
  if (removed.length) return `Готово: удалил ${removed[0].path}.`;
  return "";
}

function historyMessages(history) {
  const list = Array.isArray(history) ? history : [];
  const out = [];
  for (const message of list.slice(-MAX_HISTORY_MESSAGES)) {
    const role = message?.role === "assistant" ? "assistant" : "user";
    const content = typeof message?.content === "string" ? message.content.trim() : "";
    if (!content) continue;
    out.push({ role, content: clip(content, 4000) });
  }
  return out;
}

function parseToolInput(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

async function runInspector(options) {
  const {
    config,
    settings,
    request,
    root,
    userDataPath,
    onEvent,
    signal,
  } = options;

  const { model, provider } = resolveModel(config, request?.modelId || settings?.modelId || "");
  const adapter = getAdapter(provider.type || "openai");
  const supportsImages = modelSupportsImages(model.name || model.id, "openai");

  const elementText = describeElement(request?.element);
  const instruction = typeof request?.instruction === "string" ? request.instruction.trim() : "";
  const screenshot = typeof request?.screenshotDataUrl === "string" ? request.screenshotDataUrl : "";
  const target = request?.target === "web" ? "web" : "ide";

  const excerpts = await collectExcerpts(root, request?.element?.sourceHits);
  const promptLines = [
    "Элемент, который выбрал пользователь:",
    elementText,
    "",
    `Запрос: ${instruction || "Приведи элемент в порядок, сохранив стиль проекта."}`,
    supportsImages && screenshot
      ? "\nНа скриншоте — только этот элемент (обрезанный фрагмент интерфейса)."
      : screenshot
        ? "\nМодель текстовая, скриншот не приложен — работай по коду и стилям выше."
        : "",
  ];
  if (excerpts.length) {
    promptLines.push(
      "",
      "Фрагменты файлов-кандидатов (можно править по ним; при необходимости читай файл целиком через read_file):",
      "",
      excerpts.join("\n\n")
    );
  }

  const userParts = [{ type: "text", text: promptLines.filter(Boolean).join("\n") }];
  if (supportsImages && screenshot) {
    userParts.push({ type: "image_url", image_url: { url: screenshot } });
  }

  const messages = [
    { role: "system", content: `${buildSystemPrompt(target)}${buildSkillsBlock(request?.skills)}` },
    ...historyMessages(request?.history),
    { role: "user", content: userParts },
  ];

  const context = { root, userDataPath };
  const steps = [];
  const syntax = [];
  const touched = new Set();
  const seenReads = new Set();
  const batchSignatures = new Map();
  let lastText = "";
  let stopNote = "";
  let changed = false;
  let stallRounds = 0;
  let round = 0;

  // Лимита шагов нет и фазы «только чтение» больше нет: модель сама решает,
  // сколько читать и сколько править, пока не доведёт задачу до конца.
  while (!signal?.aborted) {
    round += 1;
    onEvent?.({ type: "thinking", step: round });

    const result = await adapter.execute({
      provider,
      model,
      messages,
      tools: TOOL_SCHEMAS,
      signal,
      onRetry: () => onEvent?.({ type: "retry" }),
    });

    const text = typeof result?.text === "string" ? result.text.trim() : "";
    const rawCalls = Array.isArray(result?.toolCalls) ? result.toolCalls : [];
    // Some gateways omit ids or send arguments as a JSON string — normalise
    // both here so history pairing and tool execution stay reliable.
    const toolCalls = rawCalls.map((call, index) => ({
      id: (call && typeof call.id === "string" && call.id) || `devinspect_${round}_${index}`,
      name: typeof call?.name === "string" ? call.name : "",
      input: parseToolInput(call?.input),
    }));

    messages.push({
      role: "assistant",
      content: text,
      ...(toolCalls.length ? { toolCalls } : {}),
    });

    if (!toolCalls.length) {
      if (text) lastText = text;
      if (signal?.aborted) break;
      // Модель «закончила», но правок нет — не принимаем это как ответ и
      // продолжаем, пока она реально не заработает или не объяснит причину.
      if (!changed) {
        stallRounds += 1;
        if (stallRounds >= STALL_LIMIT) {
          stopNote = "модель не перешла к правкам";
          break;
        }
        messages.push({
          role: "user",
          content:
            "[контроль] Работа не сделана: ни одной правки. Продолжай — прочитай то, что нужно, и внеси изменения " +
            "(edit_file / create_file / delete_file). Если правка физически невозможна — объясни одной короткой фразой, чего не хватает.",
        });
        continue;
      }
      break;
    }

    // Одинаковый набор вызовов третий раз подряд — модель зациклилась, дальше смысла нет.
    const signature = toolCalls.map((call) => `${call.name}:${JSON.stringify(call.input)}`).sort().join("|");
    const repeats = (batchSignatures.get(signature) || 0) + 1;
    batchSignatures.set(signature, repeats);
    if (repeats > 2) {
      stopNote = "зациклился на одних и тех же шагах";
      break;
    }

    let roundProgress = false;

    for (const call of toolCalls) {
      const name = call.name;
      const input = call.input;
      const readKey = `${name}:${typeof input?.path === "string" ? input.path : ""}:${input?.offset || ""}`;
      let output;

      if (READ_ONLY_TOOLS.has(name) && seenReads.has(readKey)) {
        output = {
          ok: false,
          path: typeof input?.path === "string" ? input.path : "",
          error: "этот файл уже прочитан в этом запросе — используй уже полученный текст, не читай повторно",
          repeated: true,
        };
      } else {
        if (READ_ONLY_TOOLS.has(name)) seenReads.add(readKey);
        output = await runTool(context, name, input);
      }

      const pathLabel = typeof output?.path === "string" ? output.path : "";
      steps.push({ name, path: pathLabel, ok: output?.ok === true, error: output?.error || "" });

      if (pathLabel && (name === "edit_file" || name === "create_file" || name === "delete_file")) {
        if (output?.ok) {
          changed = true;
          roundProgress = true;
          touched.add(pathLabel);
        }
      } else if (output?.ok && !output?.repeated) {
        // A successful first-time read/list is real progress (new information).
        roundProgress = true;
      }

      if (output?.syntax && pathLabel && name !== "read_file") {
        syntax.push({ file: pathLabel, ok: output.syntax.ok === true, error: output.error || "" });
      }
      if (output?.reverted && pathLabel) {
        syntax.push({
          file: pathLabel,
          ok: false,
          error:
            (output.syntax_error && `line ${output.syntax_error.line || "?"}: ${output.syntax_error.message}`) ||
            output.error ||
            "syntax error",
        });
      }
      onEvent?.({
        type: "tool",
        name,
        path: pathLabel,
        ok: output?.ok === true,
        error: output?.error || "",
      });

      messages.push({
        role: "tool",
        toolCallId: call.id,
        toolName: name,
        content: clip(JSON.stringify(output), MAX_TOOL_TEXT),
      });
    }

    // Детектор застоя (не лимит шагов): несколько кругов подряд без нового
    // результата. Любая успешная правка или новое чтение сбрасывают счётчик.
    if (roundProgress) stallRounds = 0;
    else stallRounds += 1;
    if (stallRounds >= STALL_LIMIT) {
      stopNote = "шаги перестали давать результат";
      break;
    }
  }

  const produced = summarizeSteps(steps);
  const summary = changed
    ? lastText || produced || "Готово: правки применены."
    : lastText
      ? `Не изменил: ${lastText}`
      : `Не изменил: ${stopNote || "правок не внесено"}.`;

  return {
    ok: true,
    changed,
    summary,
    model: model.name || model.id,
    provider: provider.name || provider.id,
    steps,
    syntax,
    files: [...touched],
  };
}

module.exports = {
  TOOL_SCHEMAS,
  buildSystemPrompt,
  describeElement,
  resolveModel,
  runInspector,
};
