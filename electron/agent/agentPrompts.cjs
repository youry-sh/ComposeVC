const fs = require("fs");
const path = require("path");

const PROMPTS_FILE = "agent-prompts.json";

function getPromptsPath(userDataPath) {
  return path.join(userDataPath, PROMPTS_FILE);
}

/**
 * Schema version of agent-prompts.json. Bumped only for incompatible layout
 * changes; reads tolerate every older version and any corrupt shape.
 */
const PROMPTS_VERSION = 1;

/**
 * Coerce an override value to prompt text without ever yielding "undefined" or
 * "[object Object]": a malformed tools map must degrade to "no override".
 */
function normalizePromptText(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

/**
 * Normalize the persisted tool overrides map.
 *
 * Only a plain object is accepted: an array (`"tools": []`) is a truthy object,
 * so string keys assigned to it were silently dropped by JSON.stringify, and a
 * nested object would be interpolated into a prompt as "[object Object]".
 * The literal keys "undefined"/"null" are leftovers of calls made without a
 * tool name and must never become real overrides.
 */
function normalizeToolsMap(value) {
  const tools = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return tools;
  for (const [name, raw] of Object.entries(value)) {
    const toolName = typeof name === "string" ? name.trim() : "";
    if (!toolName || toolName === "undefined" || toolName === "null") continue;
    const text = normalizePromptText(raw);
    if (text.trim()) tools[toolName] = text;
  }
  return tools;
}

/** Validate a tool name so `tools[undefined]` can never create a bogus key. */
function assertToolName(toolName) {
  if (typeof toolName !== "string" || !toolName.trim()) {
    throw new TypeError("Tool prompt name must be a non-empty string");
  }
  return toolName.trim();
}

/**
 * Read all tool & system prompt overrides from userData.
 * Returns { system: string|undefined, tools: { [toolName]: string } }
 */
async function readPromptOverrides(userDataPath) {
  try {
    const raw = await fs.promises.readFile(getPromptsPath(userDataPath), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const system = normalizePromptText(parsed.system);
      return {
        system: system.trim() ? system : undefined,
        tools: normalizeToolsMap(parsed.tools),
      };
    }
  } catch {
    /* file missing or invalid */
  }
  return { system: undefined, tools: {} };
}

// Serialize read-modify-write cycles. Two concurrent saves used to load the
// same snapshot and the last writer silently reverted the other override.
let overridesQueue = Promise.resolve();

function withOverridesLock(task) {
  const run = overridesQueue.then(task, task);
  overridesQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * Save a single tool prompt override.
 */
async function saveToolPrompt(userDataPath, toolName, content) {
  const name = assertToolName(toolName);
  const text = normalizePromptText(content);
  return withOverridesLock(async () => {
    const overrides = await readPromptOverrides(userDataPath);
    if (text.trim()) {
      overrides.tools[name] = text;
    } else {
      delete overrides.tools[name];
    }
    await writeOverrides(userDataPath, overrides);
    return true;
  });
}

/**
 * Save the system prompt override.
 */
async function saveSystemPrompt(userDataPath, content) {
  const text = normalizePromptText(content);
  return withOverridesLock(async () => {
    const overrides = await readPromptOverrides(userDataPath);
    overrides.system = text.trim() ? text : undefined;
    await writeOverrides(userDataPath, overrides);
    return true;
  });
}

/**
 * Reset a single tool prompt to default (remove override).
 */
async function resetToolPrompt(userDataPath, toolName) {
  const name = assertToolName(toolName);
  return withOverridesLock(async () => {
    const overrides = await readPromptOverrides(userDataPath);
    delete overrides.tools[name];
    await writeOverrides(userDataPath, overrides);
    return true;
  });
}

/**
 * Reset system prompt to default.
 */
async function resetSystemPrompt(userDataPath) {
  return withOverridesLock(async () => {
    const overrides = await readPromptOverrides(userDataPath);
    overrides.system = undefined;
    await writeOverrides(userDataPath, overrides);
    return true;
  });
}

/**
 * Write the overrides file atomically (<file>.tmp + rename) and create the
 * parent directory if needed. A direct write that crashed mid-flight left
 * truncated JSON, and `readPromptOverrides` then silently discarded every
 * saved override.
 */
async function writeOverrides(userDataPath, overrides) {
  const filePath = getPromptsPath(userDataPath);
  const tools = normalizeToolsMap(overrides && overrides.tools);
  const system = overrides && typeof overrides.system === "string" && overrides.system.trim()
    ? overrides.system
    : undefined;
  const payload = JSON.stringify({ version: PROMPTS_VERSION, system, tools }, null, 2);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(tmpPath, payload, "utf8");
  try {
    await fs.promises.rename(tmpPath, filePath);
  } catch (error) {
    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
}

function oneLine(value, max = 220) {
  if (typeof value !== "string") return "";
  const flat = value.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/**
 * Render the system-prompt section for skills picked by the per-chat
 * skill-scout pass. Pure string builder: no I/O, no state.
 */
function buildSkillScoutSection(input) {
  const source = Array.isArray(input) ? { skills: input } : (input || {});
  const rawSkills = Array.isArray(source.skills) ? source.skills : [];
  const seen = new Set();
  const skills = [];
  for (const entry of rawSkills) {
    const slug = typeof entry === "string"
      ? oneLine(entry, 120)
      : oneLine(entry && (entry.slug || entry.name), 120);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const description = typeof entry === "string" ? "" : oneLine(entry && entry.description);
    const name = typeof entry === "string" ? "" : oneLine(entry && entry.name, 120);
    skills.push({ slug, name: name && name !== slug ? name : "", description });
  }
  if (!skills.length) return "";
  const note = oneLine(source.note, 400);
  const lines = [];
  lines.push("## Skills Scouted For This Task");
  lines.push("");
  if (note) {
    lines.push(`Scout note: ${note}`);
    lines.push("");
  }
  lines.push("A background skill scout has already read the ENTIRE installed skill library for this exact task and selected the skills below. This selection is final and not optional.");
  lines.push("Before you act on the user's task in this workspace, you MUST load every skill listed below.");
  lines.push("Use the existing `skill` tool with `action=read` and `name` set to the skill slug, one call per skill.");
  lines.push("You must not skip any listed skill, reorder them as a substitute for reading them, or claim a skill was used without reading it first. If a skill file is missing or unreadable, say so explicitly in your reply and continue with the rest.");
  lines.push("Apply what you read while doing the task and name the skills you used in your final answer.");
  lines.push("");
  for (const skill of skills) {
    const label = skill.name ? `${skill.slug} — ${skill.name}` : skill.slug;
    const detail = skill.why || skill.description;
    lines.push(detail ? `- \`${label}\`: ${detail}` : `- \`${label}\``);
  }
  return lines.join("\n");
}

/**
 * The lever-on section: the skill library is handed to the model as inventory,
 * with no pre-matching at all.
 *
 * The old pass scored skill names/descriptions against the user's words and
 * pinned the winners, which turned "find the right skill" into a keyword
 * script. Here the agent itself reads the list and decides by meaning which
 * entries the task needs, then loads them through the `skill` tool. Empty
 * library → "" (nothing is appended to the prompt).
 */
function buildSkillDiscoverySection(input) {
  const source = Array.isArray(input) ? { skills: input } : (input || {});
  const rawSkills = Array.isArray(source.skills) ? source.skills : [];
  const seen = new Set();
  const lines = [];
  for (const entry of rawSkills) {
    if (typeof entry !== "string" && entry) {
      // Dead entries are not inventory: a disabled or unreadable skill cannot be
      // loaded, so it would only push the model into a failed `skill` call.
      if (entry.enabled === false || entry.valid === false) continue;
    }
    const slug = typeof entry === "string"
      ? oneLine(entry, 120)
      : oneLine(entry && (entry.slug || entry.name), 120);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const name = typeof entry === "string" ? "" : oneLine(entry && entry.name, 120);
    const description = typeof entry === "string" ? "" : oneLine(entry && entry.description);
    const label = name && name !== slug ? `${slug} — ${name}` : slug;
    lines.push(description ? `- \`${label}\`: ${description}` : `- \`${label}\``);
    if (lines.length >= 80) break;
  }
  if (!lines.length) return "";
  return [
    "## Skills — you pick them yourself",
    "",
    "This is the full list of skills installed on this machine, and nothing was pre-matched to the request. Decide by meaning, not by shared words, which entries this task actually needs — the choice is yours, made from the list itself.",
    "Before acting on the task, load every skill you decided to use with the existing `skill` tool: `action=read`, `name=<slug>` — one call per skill.",
    "Ignore entries that do not apply. Never claim a skill was used without reading it first; if a chosen skill is missing or unreadable, say so in your reply and continue without it.",
    "",
    ...lines,
  ].join("\n");
}

module.exports = {
  buildSkillScoutSection,
  buildSkillDiscoverySection,
  readPromptOverrides,
  saveToolPrompt,
  saveSystemPrompt,
  resetToolPrompt,
  resetSystemPrompt,
};
