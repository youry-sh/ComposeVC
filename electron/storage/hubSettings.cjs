"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_HUB_SETTINGS = {
  autoStartProxy: true,
  autoStartRunner: true,
  autoStartLocalMcp: false,
  hubAnimations: true,
  reduceMotion: false,
  restoreLastMode: false,
  cliFastRestoreSession: true,
};

let cachedPath = null;
let cachedSettings = null;

function getFilePath(userDataPath) {
  if (!cachedPath && userDataPath) {
    cachedPath = path.join(userDataPath, "hub-settings.json");
  }
  return cachedPath;
}

function getHubSettings(userDataPath) {
  if (cachedSettings) return { ...cachedSettings };
  const filePath = getFilePath(userDataPath);
  if (!filePath) return { ...DEFAULT_HUB_SETTINGS };
  try {
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      cachedSettings = { ...DEFAULT_HUB_SETTINGS, ...(raw && typeof raw === "object" ? raw : {}) };
      return { ...cachedSettings };
    }
  } catch {
    /* ignore corrupt file */
  }
  cachedSettings = { ...DEFAULT_HUB_SETTINGS };
  return { ...cachedSettings };
}

function saveHubSettings(userDataPath, patch) {
  const current = getHubSettings(userDataPath);
  const next = {
    ...current,
    ...(patch && typeof patch === "object" ? patch : {}),
  };
  cachedSettings = next;
  const filePath = getFilePath(userDataPath);
  if (filePath) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
      fs.renameSync(tmp, filePath);
    } catch (err) {
      console.warn("[hub-settings] save failed:", err?.message || err);
    }
  }
  return { ...next };
}

module.exports = {
  DEFAULT_HUB_SETTINGS,
  getHubSettings,
  saveHubSettings,
};
