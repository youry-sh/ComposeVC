/**
 * Tool schema / name helpers for cross-provider conversion.
 *
 * safeParseJSON is shared by OpenAI→Anthropic/Gemini history replay. Models and
 * proxies often mangle tool-call arguments (unescaped Windows paths, raw newlines
 * inside strings, trailing commas). A bare JSON.parse → {} drops old_string and
 * makes edit_file fail with "not found". Prefer the robust adapter parser.
 */

let _adapterSafeParse = null;
function getAdapterSafeParse() {
  if (_adapterSafeParse !== null) return _adapterSafeParse;
  try {
    // Lazy require avoids circular load with adapters that import convert helpers.
    const openai = require("../../adapters/openai.cjs");
    _adapterSafeParse = typeof openai.safeParseJson === "function" ? openai.safeParseJson : false;
  } catch {
    _adapterSafeParse = false;
  }
  return _adapterSafeParse;
}

function repairWindowsPathControlChars(str) {
  if (typeof str !== "string" || !str) return str;
  if (!/[\t\b\f]/.test(str)) return str;
  return str
    .replace(/([A-Za-z:\\/])\t(?=[A-Za-z0-9_.])/g, "$1\\t")
    .replace(/([A-Za-z0-9_.:\\/])\x08(?=[A-Za-z0-9_.])/g, "$1\\b")
    .replace(/([A-Za-z0-9_.:\\/])\f(?=[A-Za-z0-9_.])/g, "$1\\f");
}

function repairToolArgStrings(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  for (const key of Object.keys(obj)) {
    if (typeof obj[key] === "string") {
      obj[key] = repairWindowsPathControlChars(obj[key]);
    }
  }
  return obj;
}

function repairLooseJson(text) {
  let s = String(text || "").trim();
  if (!s) return s;
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  s = s.replace(/,\s*([}\]])/g, "$1");
  return s;
}

/**
 * Last-resort recovery for edit_file / path-heavy tool args when JSON is broken.
 * Mirrors electron/adapters/openai.cjs recoverToolArgsFromBrokenJson (kept local
 * so proxy convert never hard-depends on adapter internals).
 */
function recoverToolArgsFromBrokenJson(text) {
  if (!text || typeof text !== "string") return null;
  const out = {};
  const grab = (keys) => {
    for (const key of keys) {
      const re = new RegExp(
        `["']${key}["']\\s*:\\s*("(?:\\\\.|[^"\\\\])*"|(?:[\\s\\S]*?)(?=,\\s*["']\\w+["']\\s*:|\\s*}))`,
        "i"
      );
      const m = text.match(re);
      if (!m) continue;
      let raw = m[1].trim();
      if (raw.startsWith('"') && raw.endsWith('"')) {
        try {
          return repairWindowsPathControlChars(JSON.parse(raw));
        } catch {
          // fall through to unescape
        }
      }
      if (raw.startsWith('"')) raw = raw.slice(1);
      if (raw.endsWith('"')) raw = raw.slice(0, -1);
      return repairWindowsPathControlChars(
        raw
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\")
      );
    }
    return undefined;
  };
  const pathVal = grab(["path", "filePath", "file_path", "filepath", "filename", "file"]);
  const old_string = grab(["old_string", "oldString", "old", "old_text", "before", "search"]);
  const new_string = grab(["new_string", "newString", "new", "new_text", "after", "replace", "replacement"]);
  const replace_all = grab(["replace_all", "replaceAll"]);
  const content = grab(["content", "text", "body", "data"]);
  if (pathVal != null) out.path = pathVal;
  if (old_string != null) out.old_string = old_string;
  if (new_string != null) out.new_string = new_string;
  if (replace_all != null) out.replace_all = replace_all === true || replace_all === "true";
  if (content != null && out.content == null) out.content = content;
  return Object.keys(out).length ? out : null;
}

function safeParseJSON(s, fallback = {}) {
  const asArgsObject = (value) =>
    value && typeof value === "object" && !Array.isArray(value) ? repairToolArgStrings(value) : null;

  if (s == null) return fallback;
  if (typeof s === "object") {
    // Arrays/primitives are not tool arguments; every caller expects a plain object.
    return asArgsObject(s) || fallback;
  }
  const text = String(s);
  if (!text.trim()) return fallback;

  // Prefer the agent-side robust parser (handles recover + path repair).
  const adapterParse = getAdapterSafeParse();
  if (adapterParse) {
    try {
      // An empty object is a valid parse ("tool called with no arguments").
      const parsed = asArgsObject(adapterParse(text));
      if (parsed) return parsed;
    } catch {
      /* fall through */
    }
  }

  const attempts = [text, repairLooseJson(text)];
  for (const candidate of attempts) {
    if (!candidate) continue;
    try {
      // `"null"`, `"42"` and `"[]"` parse cleanly but are not argument objects.
      // Returning them verbatim sent `input: null` to Anthropic and `args: null`
      // to Gemini, which the upstream APIs reject with 400.
      const parsed = asArgsObject(JSON.parse(candidate));
      if (parsed) return parsed;
    } catch {
      /* try next */
    }
  }

  const recovered = recoverToolArgsFromBrokenJson(text);
  if (recovered) return repairToolArgStrings(recovered);
  return fallback;
}

function sanitizeToolName(name) {
  // Gemini: [a-zA-Z0-9_-]{1,64}; Claude more flexible
  return String(name || "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 64) || "tool";
}

/** OpenAI tools → Anthropic tools */
function openaiToolsToAnthropic(tools) {
  if (!Array.isArray(tools)) return [];
  return tools.map((t) => {
    const fn = t.function || t;
    return {
      name: String(fn.name || "").trim(),
      description: fn.description != null ? String(fn.description) : "",
      input_schema:
        fn.parameters && typeof fn.parameters === "object"
          ? fn.parameters
          : { type: "object", properties: {} },
    };
  }).filter((t) => t.name);
}

/** OpenAI tools → Gemini functionDeclarations */
function openaiToolsToGemini(tools) {
  if (!Array.isArray(tools)) return { functionDeclarations: [], nameMap: new Map() };
  const nameMap = new Map();
  const decls = tools.map((t) => {
    const fn = t.function || t;
    const original = String(fn.name || "").trim();
    const name = sanitizeToolName(original);
    if (name !== original) nameMap.set(name, original);
    return {
      name,
      description: fn.description != null ? String(fn.description) : "",
      parameters:
        fn.parameters && typeof fn.parameters === "object"
          ? cleanSchemaForGemini(fn.parameters)
          : { type: "object", properties: {} },
    };
  }).filter((d) => d.name);
  return { functionDeclarations: decls, nameMap };
}

const GEMINI_DROPPED_SCHEMA_KEYS = new Set([
  "$schema",
  "$id",
  "$ref",
  "$defs",
  "definitions",
  "$comment",
  "additionalProperties",
  "patternProperties",
  "unevaluatedProperties",
  "propertyNames",
  "dependencies",
  "dependentSchemas",
  "dependentRequired",
  "if",
  "then",
  "else",
  "not",
  "default",
  "examples",
  "const",
  "readOnly",
  "writeOnly",
  "deprecated",
  "contentMediaType",
  "contentEncoding",
]);

const GEMINI_SCALAR_TYPES = new Set(["string", "number", "integer", "boolean", "array", "object"]);

function geminiScalarType(value) {
  const list = Array.isArray(value) ? value : [value];
  for (const item of list) {
    const type = String(item || "").toLowerCase();
    if (GEMINI_SCALAR_TYPES.has(type)) return type;
    if (type === "float" || type === "double") return "number";
    if (type === "int" || type === "long") return "integer";
  }
  return "string";
}

function flattenSchemaUnion(schema) {
  const union = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : Array.isArray(schema.allOf)
        ? schema.allOf
        : null;
  if (!union || !union.length) return schema;
  const { anyOf, oneOf, allOf, ...rest } = schema;
  const branches = union.filter((b) => b && typeof b === "object" && !Array.isArray(b));
  const objectBranch = branches.find((b) => b.properties && typeof b.properties === "object");
  if (objectBranch) {
    const properties = { ...(rest.properties && typeof rest.properties === "object" ? rest.properties : {}) };
    const required = new Set(Array.isArray(rest.required) ? rest.required : []);
    for (const branch of branches) {
      if (!branch.properties || typeof branch.properties !== "object") continue;
      Object.assign(properties, branch.properties);
      for (const name of Array.isArray(branch.required) ? branch.required : []) required.add(name);
    }
    return { ...rest, type: "object", properties, required: [...required] };
  }
  const chosen = branches.find((b) => geminiScalarType(b.type) !== "string" || b.type) || branches[0] || {};
  return { ...rest, ...chosen };
}

function cleanSchemaForGemini(schema) {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map((item) => cleanSchemaForGemini(item));
  const source = flattenSchemaUnion(schema);
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (GEMINI_DROPPED_SCHEMA_KEYS.has(key)) continue;
    if (key === "type") {
      out.type = geminiScalarType(value);
      continue;
    }
    if (key === "properties") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const properties = {};
      for (const [name, sub] of Object.entries(value)) {
        const clean = cleanSchemaForGemini(sub);
        if (clean && typeof clean === "object") properties[name] = clean;
      }
      out.properties = properties;
      continue;
    }
    if (key === "items") {
      out.items =
        value && typeof value === "object" && !Array.isArray(value)
          ? cleanSchemaForGemini(value)
          : { type: "string" };
      continue;
    }
    if (key === "required") {
      if (Array.isArray(value)) out.required = value.filter((v) => typeof v === "string");
      continue;
    }
    if (key === "enum") {
      if (Array.isArray(value)) {
        const values = value.filter((v) =>
          typeof v === "string" || typeof v === "number" || typeof v === "boolean"
        );
        if (values.length) out.enum = values;
      }
      continue;
    }
    if (key === "nullable") {
      out.nullable = Boolean(value);
      continue;
    }
    if (value !== null && typeof value === "object") continue;
    out[key] = value;
  }
  if (out.properties) {
    out.type = "object";
    if (Array.isArray(out.required)) {
      const names = new Set(Object.keys(out.properties));
      out.required = out.required.filter((name) => names.has(name));
      if (!out.required.length) delete out.required;
    }
  }
  if (out.type !== "array") {
    delete out.items;
  } else if (!out.items || !Object.keys(out.items).length) {
    out.items = { type: "string" };
  }
  if (Array.isArray(out.enum)) {
    const matches = (v) =>
      out.type === "string"
        ? typeof v === "string"
        : out.type === "boolean"
          ? typeof v === "boolean"
          : typeof v === "number";
    out.enum = out.enum.filter(matches);
    if (!out.enum.length) delete out.enum;
  }
  return out;
}

function openaiToolChoiceToAnthropic(toolChoice) {
  if (toolChoice == null || toolChoice === "auto") return { type: "auto" };
  if (toolChoice === "none") return { type: "none" };
  if (toolChoice === "required") return { type: "any" };
  if (typeof toolChoice === "object" && toolChoice.type === "function") {
    return { type: "tool", name: toolChoice.function?.name || toolChoice.name };
  }
  return { type: "auto" };
}

function openaiToolChoiceToGemini(toolChoice) {
  if (toolChoice == null || toolChoice === "auto") return { mode: "AUTO" };
  if (toolChoice === "none") return { mode: "NONE" };
  if (toolChoice === "required") return { mode: "ANY" };
  if (typeof toolChoice === "object" && toolChoice.type === "function") {
    const name = toolChoice.function?.name || toolChoice.name;
    return { mode: "ANY", allowedFunctionNames: name ? [sanitizeToolName(name)] : undefined };
  }
  return { mode: "AUTO" };
}

module.exports = {
  safeParseJSON,
  sanitizeToolName,
  openaiToolsToAnthropic,
  openaiToolsToGemini,
  cleanSchemaForGemini,
  openaiToolChoiceToAnthropic,
  openaiToolChoiceToGemini,
};
