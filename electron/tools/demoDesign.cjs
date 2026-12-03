/**
 * demo_design — show the human 2–8 visual design variants and wait for a pick.
 *
 * Each variant is a self-contained HTML document. The tool writes them to the
 * app's own data folder — <userData>/design-demos/<project>/<slug>/ (v1.html …
 * + index.html gallery), never into the project — then blocks like ask_user
 * until the human presses «Выбрать» or «Ничего не подошло» in the demo viewer.
 * The chat card renders the variants from the tool input while it waits, and
 * from the written files afterwards.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_VARIANTS = 8;
const MAX_VARIANT_CHARS = 400_000;
/** selected[0] sent by the viewer's «Ничего не подошло» button. */
const REJECT_ALL = "__reject_all__";

function slugify(text) {
  const slug = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "design";
}

function escapeHtml(text) {
  return String(text || "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
}

/** A plain gallery so the folder is also browsable outside the IDE. */
function galleryHtml(title, variants) {
  const cards = variants
    .map(
      (variant) => `<section><h2>${variant.index}. ${escapeHtml(variant.name)}</h2>` +
        (variant.description ? `<p>${escapeHtml(variant.description)}</p>` : "") +
        `<iframe src="${variant.file}" loading="lazy"></iframe></section>`
    )
    .join("\n");
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{margin:0;padding:24px;background:#050505;color:#e8e8e8;font:13px/1.5 system-ui,sans-serif}
h1{font:400 14px ui-monospace,monospace;letter-spacing:.2em}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:24px}
h2{font-size:14px;margin:0 0 4px}p{margin:0 0 8px;color:#888;font-size:12px}iframe{width:100%;height:640px;border:1px solid #222;background:#000}</style>
</head><body><h1>${escapeHtml(title)}</h1><main>${cards}</main></body></html>`;
}

/** Objects that wrap the list under their own key, e.g. {"variants": [...]} or {"demos": {...}}. */
const VARIANT_WRAPPER_KEYS = ["variants", "demos", "designs", "options", "items", "list", "html_variants", "data", "result"];

/** Variant label taken from the document itself when the model sent raw HTML. */
function htmlTitle(html) {
  const match = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? match[1].replace(/\s+/g, " ").trim().slice(0, 48) : "";
}

const JSON_ESCAPES = [
  ["\\/", "/"],
  ["\\n", "\n"],
  ["\\r", "\r"],
  ["\\t", "\t"],
  ['\\"', '"'],
  ["\\\\", "\\"],
];

function unescapeJsonish(text) {
  return JSON_ESCAPES.reduce(
    (acc, [from, to]) => acc.split(from).join(to),
    String(text || "").replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  );
}

/**
 * Last resort when the argument JSON is unusable (unescaped quotes in the HTML,
 * a payload cut off mid-stream): the documents themselves are delimited by
 * <!doctype html … </html>, so they can be lifted straight out of the raw text.
 */
function nameBefore(text, index) {
  const before = text.slice(Math.max(0, index - 600), index);
  const names = [...before.matchAll(/"(?:name|title)"\s*:\s*"((?:[^"\\]|\\.){1,60})"/g)];
  return names.length ? unescapeJsonish(names[names.length - 1][1]).trim() : "";
}

function docsFromRawText(rawText) {
  const text = String(rawText || "");
  if (!text) return [];
  const docs = [];
  for (const match of text.matchAll(/<!(?:doctype|DOCTYPE)\s+html[\s\S]*?<\/html\s*>/g)) {
    docs.push({ name: nameBefore(text, match.index), description: "", html: unescapeJsonish(match[0]) });
  }
  return docs;
}

function describeValue(value) {
  if (value === undefined) return "nothing (no 'variants' field)";
  if (value === null) return "null";
  if (Array.isArray(value)) return `an array of ${value.length} item(s)`;
  if (typeof value === "string") return `a string of ${value.length} chars`;
  if (typeof value === "object") {
    const keys = Object.keys(value);
    return `an object with keys [${keys.slice(0, 8).join(", ")}${keys.length > 8 ? ", …" : ""}]`;
  }
  return `a ${typeof value}`;
}

/**
 * Tolerant JSON for model payloads: escapes raw newlines/tabs inside strings
 * (HTML is multi-line) and closes an array/object that was cut off mid-stream,
 * so a truncated envelope still yields its complete variants.
 */
function repairJsonText(text) {
  let out = "";
  let stringStart = -1;
  let escaped = false;
  for (const ch of text) {
    if (stringStart !== -1) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        stringStart = -1;
        continue;
      }
      out += ch === "\n" ? "\\n" : ch === "\r" ? "\\r" : ch === "\t" ? "\\t" : ch;
      continue;
    }
    if (ch === '"') {
      stringStart = out.length;
      out += ch;
      continue;
    }
    out += ch;
  }
  if (stringStart !== -1) out = out.slice(0, stringStart);
  // Drop a dangling `"key":` / trailing comma left by the truncation.
  out = out.replace(/,\s*$/, "").replace(/,?\s*"[^"]*"\s*:\s*$/, "").replace(/,\s*$/, "");

  const closers = [];
  let inString = false;
  escaped = false;
  for (const ch of out) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") closers.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") closers.pop();
  }
  return out + closers.reverse().join("");
}

/** Any shape a model may send → a flat list of variants (strings are HTML bodies). */
function coerceVariantList(value, depth = 0) {
  if (value === undefined || value === null || depth > 3) return [];
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    if (/^<(!doctype|html)/i.test(text)) return [text];
    let decoded = null;
    try {
      decoded = JSON.parse(text);
    } catch {
      try {
        decoded = JSON.parse(repairJsonText(text));
      } catch {
        decoded = null;
      }
    }
    return decoded === null ? [] : coerceVariantList(decoded, depth + 1);
  }
  if (Array.isArray(value)) return value;
  if (typeof value !== "object") return [];
  if (typeof value.html === "string" || typeof value.code === "string" || typeof value.content === "string") {
    return [value];
  }
  const wrapped = VARIANT_WRAPPER_KEYS.map((key) => value[key]).find((inner) => inner !== undefined && inner !== null);
  if (wrapped !== undefined) {
    const inner = coerceVariantList(wrapped, depth + 1);
    if (inner.length) return inner;
  }
  return Object.entries(value)
    .filter(([, inner]) => typeof inner === "string" || (inner && typeof inner === "object"))
    .map(([key, inner]) => (typeof inner === "string" ? { name: key, html: inner } : { name: key, ...inner }));
}

const VARIANT_FIELDS = ["variants", "demos", "designs", "options", "items", "list", "variants_json", "html_variants"];

function pickString(item, keys) {
  for (const key of keys) {
    if (typeof item?.[key] === "string" && item[key].trim()) return item[key];
  }
  return "";
}

function toVariant(item, i) {
  const html = typeof item === "string" ? item : pickString(item, ["html", "code", "content", "document"]);
  const name =
    (typeof item === "string" ? "" : pickString(item, ["name", "title", "label"]).trim()) ||
    htmlTitle(html) ||
    `Вариант ${i + 1}`;
  return {
    name,
    description: typeof item === "string" ? "" : pickString(item, ["description", "desc", "summary"]).trim(),
    html,
  };
}

/**
 * Whatever the model sent → { title, question, variants }.
 *
 * Models routinely send payloads the schema does not describe: the whole argument
 * object as a string or as the bare array, the real arguments nested under
 * args/arguments, variants as a JSON string, raw multi-line HTML inside it, an
 * object map {name: html}, or arguments whose JSON repair dropped the field
 * entirely (__raw keeps the provider text for that case).
 *
 * Shared with agentLoop: the chat card renders the picker from tool_start input,
 * so the tool and the UI must resolve the same payload the same way.
 */
function resolveDesignInput(input) {
  if (typeof input === "string") {
    const text = input;
    try {
      input = JSON.parse(text);
    } catch {
      input = { __raw: text };
    }
  }
  if (Array.isArray(input)) input = { variants: input };
  if (!input || typeof input !== "object") input = {};

  const readField = (obj, keys) => {
    for (const key of keys) {
      if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== "") return obj[key];
    }
    return undefined;
  };
  const nested = ["args", "arguments", "payload", "params"]
    .map((key) => input[key])
    .find((inner) => inner && typeof inner === "object" && !Array.isArray(inner));
  if (nested && readField(input, VARIANT_FIELDS) === undefined) {
    input = { ...nested, title: input.title ?? nested.title, question: input.question ?? nested.question };
  }

  const rawText = typeof input.__raw === "string" ? input.__raw : "";
  const source = readField(input, VARIANT_FIELDS);
  let raw = coerceVariantList(source);
  let recovery = "";
  if (raw.length < 2 && rawText) {
    const fromArgs = coerceVariantList(rawText);
    if (fromArgs.length > raw.length) {
      raw = fromArgs;
      recovery = "rebuilt from the raw tool arguments";
    }
  }
  let parsed = raw.map(toVariant);
  const withHtml = () => parsed.filter((item) => item.html.trim()).length;
  if (rawText && withHtml() < 2) {
    const docs = docsFromRawText(rawText);
    if (docs.length > withHtml()) {
      parsed = docs.map(toVariant);
      recovery = `recovered ${docs.length} document(s) from the raw tool arguments`;
    }
  }
  const missingHtml = parsed.map((item, i) => (item.html.trim() ? null : i + 1)).filter(Boolean);
  const variants = parsed.filter((item) => item.html.trim());
  // A missing title must never fail the call: fall back to the question, then to
  // the first variant's own label, so the human still sees a header.
  const title =
    pickString(input, ["title", "name", "design"]).trim() ||
    pickString(input, ["question"]).trim() ||
    variants.map((item) => item.name.trim()).find((name) => name && !/^Вариант \d+$/.test(name)) ||
    "Дизайн";
  const diagnostics =
    `demo_design needs at least 2 variants with a complete "html". ` +
    `Received ${describeValue(source)}` +
    (rawText ? `, ${rawText.length} chars of arguments` : "") +
    (recovery ? `; ${recovery}` : "") +
    (missingHtml.length ? `; item(s) ${missingHtml.join(", ")} have no "html"` : "") +
    `. The tool call was cut off before every document finished: call demo_design again with all 8 complete ` +
    `variants (each a full <!doctype html> … </html> document) in one JSON array.`;

  return { title, question: pickString(input, ["question"]).trim(), variants, diagnostics };
}

module.exports = {
  name: "demo_design",  description:
    "Show the human several visual DESIGN VARIANTS as live demos and WAIT for them to pick one. " +
    "Use for any design / UI / styling / layout / branding / animation-look decision BEFORE implementing it. " +
    "Call shape: demo_design({ title?, question?, variants: [{ name, description?, html }] }) — `variants` is the only " +
    "required field; `title` is an optional 2-6 word label ('Chat panel', 'Sidebar workspaces list'), `question` an " +
    "optional one-line note about what to compare. " +
    "Send 8 genuinely different variants (never fewer than 2, never colour tweaks of one idea). EVERY variant needs " +
    "'name' (2-4 words) and 'html' — the COMPLETE self-contained document (<!doctype html> … </html>, inline CSS/JS, " +
    "no external files except Google Fonts / cdnjs) showing the real element at real size with realistic content in the " +
    "project's own visual style. Never split variants across calls; never pass html as a file path, a fragment or '...'. " +
    "Send `variants` as a real JSON array of objects, one complete document per variant: a payload that is too large gets " +
    "cut off mid-document. " +
    "The chat shows a «Просмотреть демо» button that opens a large viewer; the call BLOCKS until the human presses " +
    "«Выбрать». Then implement ONLY the chosen variant (plus any comment they add) — ignore the others, even if other " +
    "tasks are pending. If the human rejects ALL variants («Ничего не подошло») the result has rejected=true with their " +
    "reason: call demo_design again with a NEW set of 8 variants that take a clearly different direction and address " +
    "the feedback — implement nothing from the rejected set. Files are kept in the app data folder, not in the project. " +
    "Skip it for logic/bug fixes and for small tweaks to an already chosen design.",
  isReadOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      title: {
        type: "string",
        description:
          "Optional 2-6 word label of what is being designed, e.g. 'Chat panel' or 'Sidebar workspaces list'. " +
          "Shown as the card + viewer header; falls back to `question`, then to the first variant name, then to «Дизайн».",
      },
      question: {
        type: "string",
        description: "Optional short note shown above the variants (what to compare).",
      },
      variants: {
        type: "array",
        minItems: 2,
        maxItems: MAX_VARIANTS,
        description:
          "8 distinct variants (2 minimum). EVERY item is an object with ALL of: " +
          '"name" (short label, required), "description" (one sentence), "html" (full document, required). ' +
          'Example item: {"name": "Explorer Tree", "description": "Dense IDE tree", "html": "<!doctype html><html>...</html>"}',
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Short variant name (2-4 words)." },
            description: { type: "string", description: "One sentence: what makes this variant different." },
            html: { type: "string", description: "Complete self-contained HTML document for this variant." },
          },
          required: ["name", "html"],
        },
      },
    },
    required: ["variants"],
  },
  async execute(input, context = {}) {
    const resolved = resolveDesignInput(input);
    const { title, variants } = resolved;
    if (variants.length < 2) throw new Error(resolved.diagnostics);
    if (variants.length > MAX_VARIANTS) throw new Error(`demo_design accepts at most ${MAX_VARIANTS} variants`);
    const tooBig = variants.find((item) => item.html.length > MAX_VARIANT_CHARS);
    if (tooBig) throw new Error(`variant '${tooBig.name}' is too large (max ${MAX_VARIANT_CHARS} chars)`);

    if (!context.askUser || typeof context.askUser !== "function") {
      throw new Error("demo_design is not available in this session (no chat UI to choose in)");
    }

    // App data, not the project: demos are scratch material for a decision and
    // must never show up in the user's repository.
    const base = path.join(context.userDataPath || path.join(os.tmpdir(), "composevc"), "design-demos");
    const project = context.rootPath ? slugify(path.basename(context.rootPath)) : "no-project";
    const now = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const folder = path.join(base, project, `${slugify(title)}-${stamp}`);
    await fs.promises.mkdir(folder, { recursive: true });
    const written = [];
    for (let i = 0; i < variants.length; i += 1) {
      const file = `v${i + 1}.html`;
      await fs.promises.writeFile(path.join(folder, file), variants[i].html, "utf8");
      written.push({ index: i + 1, name: variants[i].name, description: variants[i].description, file });
    }
    const gallery = path.join(folder, "index.html");
    await fs.promises.writeFile(gallery, galleryHtml(title, written), "utf8");

    const answer = await context.askUser({
      toolCallId: context.toolCallId,
      question: title,
      options: written.map((item) => `${item.index}. ${item.name}`),
      multiSelect: false,
      allowFreeText: true,
    });

    const variantsOut = written.map((item) => ({ ...item, path: path.join(folder, item.file) }));

    if (answer?.selected?.[0] === REJECT_ALL) {
      const reason = String(answer?.answer || "").trim();
      return {
        title,
        folder,
        gallery,
        variants: variantsOut,
        chosen: null,
        rejected: true,
        comment: reason,
        next:
          `The human rejected ALL ${written.length} variants (${written.map((item) => `«${item.name}»`).join(", ")})` +
          (reason ? `. Their feedback: ${reason}` : " without a comment") +
          `. Do NOT implement any of them. Call demo_design again with a new set of 8 variants that take a ` +
          `clearly different direction and address the feedback, then wait for the pick.`,
      };
    }

    // Free text typed in the composer ("вариант 8", "8") picks by the first number in it.
    const pickSource = String(answer?.selected?.[0] || answer?.answer || "");
    const picked = Number.parseInt(pickSource, 10) || Number.parseInt((/\d+/.exec(pickSource) || [""])[0], 10);
    const chosen = written.find((item) => item.index === picked) || null;
    const comment = String(answer?.answer || "").replace(/^\d+\.\s*[^\n]*\n?/, "").trim();

    return {
      title,
      folder,
      gallery,
      variants: variantsOut,
      chosen: chosen ? { ...chosen, path: path.join(folder, chosen.file) } : null,
      rejected: false,
      comment,
      next: chosen
        ? `The human chose variant ${chosen.index} «${chosen.name}». Implement exactly that design` +
          (comment ? ` with their comment: ${comment}` : "") +
          `. Its HTML is ${path.join(folder, chosen.file)}. Ignore the other variants.`
        : `The human answered without picking a variant: ${String(answer?.answer || "").trim()}`,
    };
  },
  resolveDesignInput,
};
