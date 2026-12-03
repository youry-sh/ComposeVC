const { path, app, BrowserWindow, fs } = require("./00-requires.cjs");
const p01 = require("./app-root-path.cjs");
const p07 = require("./normalize-provider-config.cjs");


/** A fresh install has no providers and no models until the user connects one. */
const defaultProviderConfig = {
  tokenCountingMode: "provider",
  providers: [],
  models: [],
  selectedModelId: "",
  aiRuntime: {
    agentCompletionNotifications: true,
    maxContextTokens: p01.DEFAULT_MAX_CONTEXT_TOKENS,
    autoCompactTokens: p01.DEFAULT_AUTO_COMPACT_TOKENS,
    cloudflareAccountId: "",
    cloudflareApiToken: "",
    inlineHintEnabled: false,
    inlineHintModelId: "",
  },
};


function getProviderConfigPath() {
  return path.join(app.getPath("userData"), "providers_config.json");
}


async function readProviderConfig() {
  const configPath = getProviderConfigPath();
  let raw;
  try {
    raw = await fs.promises.readFile(configPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") return p07.normalizeProviderConfig(defaultProviderConfig);
    // First run only: seed the defaults. Never overwrite an existing file here.
    await writeProviderConfig(defaultProviderConfig);
    return p07.normalizeProviderConfig(defaultProviderConfig);
  }
  try {
    return p07.normalizeProviderConfig(dropSeededPlaceholder(JSON.parse(raw)));
  } catch {
    // Unreadable file: keep it aside instead of silently replacing the user's setup.
    await fs.promises.copyFile(configPath, `${configPath}.broken-${Date.now()}`).catch(() => {});
    try {
      return p07.normalizeProviderConfig(JSON.parse(await fs.promises.readFile(`${configPath}.bak`, "utf8")));
    } catch {
      return p07.normalizeProviderConfig(defaultProviderConfig);
    }
  }
}


/**
 * Older builds seeded an untouched "OpenAI / gpt-4o" stub without a key. Read it
 * as "nothing connected" so those installs show no fake provider either.
 */
function dropSeededPlaceholder(config) {
  const providers = Array.isArray(config && config.providers) ? config.providers : null;
  const models = Array.isArray(config && config.models) ? config.models : null;
  if (!providers || !models || providers.length !== 1 || models.length !== 1) return config;
  const [provider] = providers;
  const [model] = models;
  const seeded =
    provider && provider.id === "openai" && provider.name === "OpenAI" && !provider.apiKey && !provider.api_key &&
    model && model.id === "gpt-4o" && model.providerId === "openai" && (model.name || "gpt-4o") === "gpt-4o";
  return seeded ? { ...config, providers: [], models: [], selectedModelId: "" } : config;
}


// Saves arrive per keystroke: serialize them and write atomically (tmp + rename),
// keeping the previous good file as .bak.
let providerConfigWriteChain = Promise.resolve();


async function writeProviderConfig(config) {
  const configPath = getProviderConfigPath();
  const normalized = p07.normalizeProviderConfig(config, { keepEmptyNames: true });
  const write = async () => {
    await fs.promises.mkdir(path.dirname(configPath), { recursive: true });
    const tmp = `${configPath}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(normalized, null, 2));
    await fs.promises.copyFile(configPath, `${configPath}.bak`).catch(() => {});
    await fs.promises.rename(tmp, configPath);
  };
  const run = providerConfigWriteChain.then(write, write);
  providerConfigWriteChain = run.catch(() => {});
  await run;
  return normalized;
}


function normalizeProviderType(type) {
  return "openai";
}
exports.defaultProviderConfig = defaultProviderConfig;
exports.getProviderConfigPath = getProviderConfigPath;
exports.readProviderConfig = readProviderConfig;
exports.providerConfigWriteChain = providerConfigWriteChain;
exports.writeProviderConfig = writeProviderConfig;
exports.normalizeProviderType = normalizeProviderType;
