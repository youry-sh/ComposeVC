const fs = require("fs");
const path = require("path");

const GLOBAL_INSTRUCTIONS_FILE = "instructions.md";
const PROJECT_DIR_NAME = ".lopster";
const PROJECT_INSTRUCTIONS_FILE = "instructions.md";
/**
 * Per-chat-panel project instructions. A panel that turns isolation on keeps its
 * own text here; every other panel keeps reading `.lopster/instructions.md`.
 */
const PANEL_DIR_NAME = "panel-instructions";
const PANEL_STATE_FILE = "panel-instructions.json";
const PANEL_STATE_VERSION = 1;

function getGlobalInstructionsPath(userDataPath) {
  return path.join(userDataPath, GLOBAL_INSTRUCTIONS_FILE);
}

function getProjectInstructionsPath(rootPath) {
  return path.join(rootPath, PROJECT_DIR_NAME, PROJECT_INSTRUCTIONS_FILE);
}

async function readGlobalInstructions(userDataPath) {
  try {
    return await fs.promises.readFile(getGlobalInstructionsPath(userDataPath), "utf8");
  } catch {
    return "";
  }
}

async function saveGlobalInstructions(userDataPath, content) {
  await fs.promises.writeFile(getGlobalInstructionsPath(userDataPath), content || "", "utf8");
  return content || "";
}

async function readProjectInstructions(rootPath) {
  if (!rootPath) return "";
  try {
    return await fs.promises.readFile(getProjectInstructionsPath(rootPath), "utf8");
  } catch {
    return "";
  }
}

async function saveProjectInstructions(rootPath, content) {
  if (!rootPath) {
    throw new Error("No project folder is open — project instructions require an open folder");
  }
  const dir = path.join(rootPath, PROJECT_DIR_NAME);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(getProjectInstructionsPath(rootPath), content || "", "utf8");
  return content || "";
}

async function readAllInstructions(userDataPath, rootPath, panelId) {
  const [globalText, sharedProject, panel] = await Promise.all([
    readGlobalInstructions(userDataPath),
    readProjectInstructions(rootPath),
    readPanelInstructions(rootPath, panelId),
  ]);
  return {
    global: globalText,
    // Effective text for the requesting panel — the agent consumes this field.
    project: panel.isolated ? panel.text : sharedProject,
    sharedProject,
    panelProject: panel.text,
    isolated: panel.isolated,
    panelId: panel.panelId,
  };
}

function normalizePanelId(panelId) {
  const raw = typeof panelId === "string" ? panelId.trim() : "";
  if (!raw) return "";
  return raw.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120);
}

function getPanelDir(rootPath) {
  return path.join(rootPath, PROJECT_DIR_NAME, PANEL_DIR_NAME);
}

function getPanelStatePath(rootPath) {
  return path.join(rootPath, PROJECT_DIR_NAME, PANEL_STATE_FILE);
}

function getPanelInstructionsPath(rootPath, panelId) {
  const safeId = normalizePanelId(panelId);
  if (!rootPath || !safeId) return null;
  return path.join(getPanelDir(rootPath), `${safeId}.md`);
}

/** Atomic write: mkdir -p, write .tmp, rename over the target. */
async function writeFileAtomic(target, content) {
  const dir = path.dirname(target);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now().toString(16)}.${Math.random()
    .toString(16)
    .slice(2, 8)}.tmp`;
  await fs.promises.writeFile(tmp, content || "", "utf8");
  await fs.promises.rename(tmp, target);
}

async function readPanelState(rootPath) {
  const empty = { version: PANEL_STATE_VERSION, panels: {} };
  if (!rootPath) return empty;
  try {
    const raw = await fs.promises.readFile(getPanelStatePath(rootPath), "utf8");
    const parsed = JSON.parse(raw);
    const source = parsed && typeof parsed === "object" && parsed.panels && typeof parsed.panels === "object"
      ? parsed.panels
      : {};
    const panels = {};
    for (const [key, value] of Object.entries(source)) {
      const id = normalizePanelId(key);
      if (!id || !value || typeof value !== "object") continue;
      panels[id] = {
        isolated: value.isolated === true,
        updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
      };
    }
    return { version: PANEL_STATE_VERSION, panels };
  } catch {
    // Missing file or corrupt JSON: no panel is isolated yet.
    return empty;
  }
}

async function readPanelInstructions(rootPath, panelId) {
  const id = normalizePanelId(panelId);
  if (!rootPath || !id) {
    return { panelId: id, isolated: false, text: "", hasText: false, updatedAt: "" };
  }
  const state = await readPanelState(rootPath);
  const entry = state.panels[id];
  let text = "";
  try {
    text = await fs.promises.readFile(getPanelInstructionsPath(rootPath, id), "utf8");
  } catch {
    text = "";
  }
  return {
    panelId: id,
    isolated: entry?.isolated === true,
    text,
    hasText: Boolean(text.trim()),
    updatedAt: entry?.updatedAt || "",
  };
}

async function savePanelInstructions(rootPath, panelId, content, isolated) {
  if (!rootPath) {
    throw new Error("No project folder is open — panel instructions require an open folder");
  }
  const id = normalizePanelId(panelId);
  if (!id) {
    throw new Error("A chat panel id is required for isolated project instructions");
  }
  const text = typeof content === "string" ? content : "";
  await writeFileAtomic(getPanelInstructionsPath(rootPath, id), text);
  const state = await readPanelState(rootPath);
  const nextIsolated = isolated !== false;
  state.panels[id] = {
    isolated: nextIsolated,
    updatedAt: new Date().toISOString(),
  };
  await writeFileAtomic(getPanelStatePath(rootPath), JSON.stringify(state, null, 2));
  return { panelId: id, isolated: nextIsolated, text };
}

module.exports = {
  readGlobalInstructions,
  saveGlobalInstructions,
  readProjectInstructions,
  saveProjectInstructions,
  readAllInstructions,
  readPanelInstructions,
  savePanelInstructions,
};
