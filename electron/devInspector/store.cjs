/**
 * Dev Inspector settings — one small userData JSON file.
 *
 * The inspector is its own mini agent: it needs a default model (empty =
 * "same as chat") and the list of skills the user ticked for it. Keeping the
 * file separate from providers_config.json means the feature never rewrites the
 * chat configuration, and a corrupt/missing file simply falls back to defaults.
 */
"use strict";

const fs = require("fs");
const path = require("path");

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

const VERSION = 1;
const FILE_NAME = "dev-inspector.json";
const MAX_SKILLS = 12;

function storePath(userDataPath) {
  const base = typeof userDataPath === "string" ? userDataPath.trim() : "";
  if (!base) throw new Error("userDataPath is required");
  return path.join(base, FILE_NAME);
}

function uniqueStrings(value, max) {
  const out = [];
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    const text = typeof item === "string" ? item.trim() : "";
    if (!text || out.includes(text)) continue;
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

function normalize(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    version: VERSION,
    /** Empty string = use the active chat model. */
    modelId: typeof src.modelId === "string" ? src.modelId.trim() : "",
    /** Skills ticked for the inspector (slugs), injected into its prompt. */
    skills: uniqueStrings(src.skills, MAX_SKILLS),
    updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : "",
  };
}

async function read(userDataPath) {
  try {
    const raw = await fs.promises.readFile(storePath(userDataPath), "utf8");
    return normalize(JSON.parse(raw));
  } catch {
    return normalize(null);
  }
}

async function write(userDataPath, patch) {
  const current = await read(userDataPath);
  const source = patch && typeof patch === "object" ? patch : {};
  const next = normalize({
    modelId: source.modelId === undefined ? current.modelId : source.modelId,
    skills: source.skills === undefined ? current.skills : source.skills,
    updatedAt: new Date().toISOString(),
  });
  await ensureDir(String(userDataPath || ""));
  await writeJsonAtomic(storePath(userDataPath), next);
  return next;
}

module.exports = { VERSION, MAX_SKILLS, storePath, normalize, read, write };
