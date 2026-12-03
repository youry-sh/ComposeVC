/**
 * webSearchConfig — web_search / web_fetch backend credentials (single source of truth).
 *
 * Stored at <userData>/web-search/config.json (outside the app bundle, so it survives
 * updates and works from a read-only asar).
 *
 * Fields:
 *   jina_api_key       — Jina AI key (Authorization: Bearer). Unlocks s.jina.ai search and
 *                        raises r.jina.ai reader limits. Optional: without it Jina still
 *                        works as a keyless proxy for DuckDuckGo + page reading.
 *   parallel_api_key   — Parallel AI key (x-api-key) for https://api.parallel.ai/v1/search.
 *   parallel_enabled   — the "lever": when true (and a key is set) Parallel runs first.
 *   parallel_mode      — Parallel search mode: turbo | fast | basic | advanced.
 *   urlscan_api_key    — urlscan.io key (API-Key header). Optional: search is keyless;
 *                        the key unlocks full scan reports (/result/) and higher limits.
 *   shodan_api_key     — Shodan key (?key= query param) for the `shapi` tool. REQUIRED for
 *                        that tool — it has no keyless mode; without it `shapi` returns a
 *                        clear "set the key in Settings" error.
 *
 * Env vars JINA_API_KEY / PARALLEL_API_KEY / URLSCAN_API_KEY / SHODAN_API_KEY are used when the stored key is empty.
 * Writes are atomic (tmp + rename) so a crash never leaves a half-written JSON.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const PARALLEL_MODES = ["turbo", "fast", "basic", "advanced"];

function resolveUserData() {
  try {
    const { app } = require("electron");
    if (app && typeof app.getPath === "function") return app.getPath("userData");
  } catch {
    // not running inside Electron (tests / CLI) — fall through
  }
  return path.join(os.homedir(), ".composevc");
}

/** Absolute path of the config file. */
function configPath(userDataPath) {
  return path.join(userDataPath || resolveUserData(), "web-search", "config.json");
}

function defaultConfig() {
  return {
    jina_api_key: "",
    parallel_api_key: "",
    parallel_enabled: false,
    parallel_mode: "fast",
    urlscan_api_key: "",
    shodan_api_key: "",
  };
}

function normalizeConfig(data = {}) {
  const mode = String(data?.parallel_mode || "").trim();
  return {
    jina_api_key: String(data?.jina_api_key || "").trim(),
    parallel_api_key: String(data?.parallel_api_key || "").trim(),
    parallel_enabled: data?.parallel_enabled === true,
    parallel_mode: PARALLEL_MODES.includes(mode) ? mode : "fast",
    urlscan_api_key: String(data?.urlscan_api_key || "").trim(),
    shodan_api_key: String(data?.shodan_api_key || "").trim(),
  };
}

/** Read the stored config; never throws — returns defaults when absent/corrupt. */
function readConfigSync(userDataPath) {
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(configPath(userDataPath), "utf8")));
  } catch {
    return defaultConfig();
  }
}

async function readConfig(userDataPath) {
  return readConfigSync(userDataPath);
}

/** Stored config with env-var fallbacks applied — what the tools actually use. */
function effectiveConfig(userDataPath) {
  const cfg = readConfigSync(userDataPath);
  return {
    ...cfg,
    jina_api_key: cfg.jina_api_key || String(process.env.JINA_API_KEY || "").trim(),
    parallel_api_key: cfg.parallel_api_key || String(process.env.PARALLEL_API_KEY || "").trim(),
    urlscan_api_key: cfg.urlscan_api_key || String(process.env.URLSCAN_API_KEY || "").trim(),
    shodan_api_key: cfg.shodan_api_key || String(process.env.SHODAN_API_KEY || "").trim(),
  };
}

/**
 * Merge a patch into the stored config and persist it atomically.
 * `null`/`undefined` fields keep their current value (partial saves are safe).
 */
async function writeConfig(patch = {}, userDataPath) {
  const current = readConfigSync(userDataPath);
  const next = normalizeConfig({
    jina_api_key: patch.jina_api_key ?? current.jina_api_key,
    parallel_api_key: patch.parallel_api_key ?? current.parallel_api_key,
    parallel_enabled: patch.parallel_enabled ?? current.parallel_enabled,
    parallel_mode: patch.parallel_mode ?? current.parallel_mode,
    urlscan_api_key: patch.urlscan_api_key ?? current.urlscan_api_key,
    shodan_api_key: patch.shodan_api_key ?? current.shodan_api_key,
  });
  const file = configPath(userDataPath);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(next, null, 2), "utf8");
  await fs.promises.rename(tmp, file);
  return next;
}

module.exports = {
  PARALLEL_MODES,
  configPath,
  defaultConfig,
  readConfig,
  readConfigSync,
  effectiveConfig,
  writeConfig,
};
