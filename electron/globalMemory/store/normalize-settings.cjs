const { fs, path, crypto } = require("./00-requires.cjs");
const { MAX_DIG_MINUTES, MIN_DIG_MINUTES, DEFAULT_SETTINGS, rootOf, SETTINGS_FILE, ensureLayout } = require("./root-folder.cjs");


function normalizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const minutes = Number(src.digMinutes);
  return {
    digMinutes: Number.isFinite(minutes)
      ? Math.min(MAX_DIG_MINUTES, Math.max(MIN_DIG_MINUTES, Math.round(minutes * 2) / 2))
      : DEFAULT_SETTINGS.digMinutes,
    modelId: typeof src.modelId === "string" ? src.modelId.trim() : "",
    autoJournal: src.autoJournal !== false,
    confirmOnMemory: src.confirmOnMemory === true,
  };
}


function readSettings(userDataPath) {
  try {
    const raw = fs.readFileSync(path.join(rootOf(userDataPath), SETTINGS_FILE), "utf8");
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}


async function writeAtomic(target, text) {
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now().toString(16)}.${Math.random().toString(16).slice(2, 6)}.tmp`;
  await fs.promises.writeFile(tmp, text, "utf8");
  await fs.promises.rename(tmp, target);
}


async function writeSettings(userDataPath, patch) {
  const root = ensureLayout(userDataPath);
  const next = normalizeSettings({ ...readSettings(userDataPath), ...(patch || {}) });
  await writeAtomic(path.join(root, SETTINGS_FILE), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}


/** Same resolution rule as the skill scout: configured model if usable, else the chat model. */
function resolveMemoryModel(config, settings, fallbackModel, fallbackProvider) {
  const wanted = String(settings?.modelId || "").trim().toLowerCase();
  const fallback = { model: fallbackModel || null, provider: fallbackProvider || null };
  if (!wanted) return fallback;
  const models = Array.isArray(config?.models) ? config.models : [];
  const providers = Array.isArray(config?.providers) ? config.providers : [];
  const model =
    models.find((item) => String(item?.id || "").toLowerCase() === wanted) ||
    models.find((item) => String(item?.name || "").toLowerCase() === wanted) ||
    null;
  if (!model) return fallback;
  const provider = model.providerId ? providers.find((item) => item?.id === model.providerId) || null : fallbackProvider;
  if (!provider?.apiKey) return fallback;
  return { model, provider };
}


// ── writing ───────────────────────────────────────────────────────────────

const queues = new Map();


/** Serialize work per key so concurrent chats never interleave or race a rollover. */
function enqueue(key, job) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.then(job, job);
  queues.set(key, next.catch(() => {}));
  next
    .finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    })
    .catch(() => {});
  return next;
}


const pad = (n) => String(n).padStart(2, "0");

const dayStamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const monthStamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

const timeStamp = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;


function slugify(value, max = 60) {
  const slug = String(value || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
  return slug || "note";
}


const oneLine = (value, max) => {
  const flat = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  return max && flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};


function listOf(value) {
  if (Array.isArray(value)) return value.map((item) => oneLine(item, 200)).filter(Boolean);
  if (typeof value === "string") return value.split(",").map((item) => oneLine(item, 200)).filter(Boolean);
  return [];
}


/** Readable, collision-free project folder: name + short hash of the root path. */
function projectFolder(entry) {
  const root = typeof entry.rootPath === "string" ? entry.rootPath.trim() : "";
  const name = oneLine(entry.project || (root ? path.basename(root) : ""), 80);
  if (!root && !name) return "_global";
  const hash = crypto.createHash("sha1").update(root || name).digest("hex").slice(0, 6);
  return `${slugify(name || "project", 40)}-${hash}`;
}
module.exports = { normalizeSettings, readSettings, writeAtomic, writeSettings, resolveMemoryModel, queues, enqueue, pad, dayStamp, monthStamp, timeStamp, slugify, oneLine, listOf, projectFolder };
