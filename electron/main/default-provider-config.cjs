const { path, app, BrowserWindow, fs } = require("./00-requires.cjs");
const p01 = require("./app-root-path.cjs");
const p07 = require("./normalize-provider-config.cjs");


const defaultProviderConfig = {
  tokenCountingMode: "provider",
  providers: [
    {
      id: "openai",
      name: "OpenAI",
      type: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
    },
  ],
  models: [
    { id: "gpt-4o", name: "gpt-4o", providerId: "openai", contextLimit: p01.MAX_MODEL_CONTEXT_TOKENS },
  ],
  selectedModelId: "gpt-4o",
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
    return p07.normalizeProviderConfig(JSON.parse(raw));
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
