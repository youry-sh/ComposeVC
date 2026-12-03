const openai = require("./openai.cjs");
const anthropic = require("./anthropic.cjs");
const gemini = require("./gemini.cjs");

const adapters = {
  openai,
  "openai-compat": openai,
  "openai-compatible": openai,
  anthropic,
  gemini,
};

function getAdapter(type) {
  // Own-property lookup with a normalized key: `type` may be missing, have
  // odd casing/whitespace, or be a prototype key like "constructor".
  const key = typeof type === "string" ? type.trim().toLowerCase() : type ?? "";
  const adapter = Object.prototype.hasOwnProperty.call(adapters, key) ? adapters[key] : null;
  if (!adapter) {
    throw new Error(`Unsupported provider format: ${type}`);
  }
  return adapter;
}

module.exports = { getAdapter };
