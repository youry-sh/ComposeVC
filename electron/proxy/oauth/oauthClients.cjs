/**
 * Third-party OAuth client credentials (Gemini CLI, Antigravity, GitHub Copilot,
 * Windsurf) — kept OUT of the public source tree.
 *
 * Lookup order for each value:
 *   1. environment variable (names below)
 *   2. <resources>/oauth-clients.json   — packaged apps; written at build time by
 *      scripts/package-dist.mjs from COMPOSEVC_OAUTH_CLIENTS (a GitHub Actions
 *      secret) or from the local file below
 *   3. <repo>/oauth-clients.local.json   — local development (gitignored)
 * Missing values come back as "" and the login flow reports that the provider
 * is not configured instead of crashing.
 *
 * File shape (both files):
 *   {
 *     "gemini":      { "clientId": "…", "clientSecret": "…" },
 *     "antigravity": { "clientId": "…", "clientSecret": "…" },
 *     "copilot":     { "clientId": "…", "clientSecret": "…" },
 *     "windsurf":    { "clientId": "…", "firebaseApiKey": "…" }
 *   }
 */

const fs = require("fs");
const path = require("path");

const FILE_NAME = "oauth-clients.json";
const LOCAL_FILE_NAME = "oauth-clients.local.json";

const ENV = {
  gemini: { clientId: "GEMINI_OAUTH_CLIENT_ID", clientSecret: "GEMINI_OAUTH_CLIENT_SECRET" },
  antigravity: { clientId: "ANTIGRAVITY_OAUTH_CLIENT_ID", clientSecret: "ANTIGRAVITY_OAUTH_CLIENT_SECRET" },
  copilot: { clientId: "COPILOT_OAUTH_CLIENT_ID", clientSecret: "COPILOT_OAUTH_CLIENT_SECRET" },
  windsurf: { clientId: "WINDSURF_CLIENT_ID", firebaseApiKey: "WINDSURF_FIREBASE_API_KEY" },
};

function readJson(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function defaultSources() {
  const files = [];
  if (process.resourcesPath) files.push(path.join(process.resourcesPath, FILE_NAME));
  files.push(path.join(__dirname, "..", "..", "..", LOCAL_FILE_NAME));
  return files;
}

let cached = null;

function loadFiles(files) {
  const merged = {};
  // Later sources only fill gaps: the packaged file wins over the dev file.
  for (const file of files) {
    const data = readJson(file);
    if (!data) continue;
    for (const [provider, values] of Object.entries(data)) {
      if (!values || typeof values !== "object") continue;
      merged[provider] = { ...values, ...(merged[provider] || {}) };
    }
  }
  return merged;
}

/**
 * @param {"gemini"|"antigravity"|"copilot"|"windsurf"} provider
 * @param {{ env?: NodeJS.ProcessEnv, files?: string[] }} [options] test hooks
 * @returns {Record<string, string>}
 */
function getOAuthClient(provider, options = {}) {
  const env = options.env || process.env;
  const fileData = options.files ? loadFiles(options.files) : (cached ||= loadFiles(defaultSources()));
  const fromFile = fileData[provider] || {};
  const keys = ENV[provider] || {};
  const out = {};
  for (const [key, envName] of Object.entries(keys)) {
    out[key] = String(env[envName] || fromFile[key] || "").trim();
  }
  return out;
}

module.exports = { getOAuthClient, FILE_NAME, LOCAL_FILE_NAME, ENV };
