/**
 * Shared harness for `tests/skills/*` (spec M6 / M7 / M9 / M11).
 *
 * The tests drive the REAL main-process modules:
 *   electron/skills/index.cjs        — IPC handlers (preview lease, remove, records)
 *   electron/skills/skillsInstall.cjs— prepare / commit / cancel / importFolder / previewFile / sweep
 *   electron/skills/skillsStore.cjs  — the `<userData>/skills/skills.json` index
 *   electron/skills/skillsStore.cjs  — the real index store (tmp "profile")
 *
 * Exactly two seams are stubbed, because a plain `node` run has neither:
 *   • `electron` — `index.cjs` destructures ipcMain / BrowserWindow / shell at
 *     require time. The stub records every handler so a test calls them the way
 *     the IPC layer does (event first, then the payload);
 *   • `../context.cjs` — the prompt-cache invalidator is M11 step 4. The real
 *     module pulls in the whole prompt stack; the transaction only needs to know
 *     "did step 4 run" and "can step 4 fail", which a counter + a swappable
 *     `failure` answers exactly. Everything else (delete steps 1–3, restore,
 *     leases, index) runs against the real implementations.
 *
 * Every test uses its own `fs.mkdtemp` folder as `userDataPath`, so the real
 * user profile is never read or written and nothing here reaches the network.
 */

const Module = require("module");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const ELECTRON_DIR = path.join(PROJECT_ROOT, "electron");

/** The one file that makes a folder a skill. */
const SKILL_FILE = "SKILL.md";

const state = {
  installed: false,
  originalLoad: null,
  handlers: new Map(),
  windows: [],
  progress: [],
};

/* --------------------------------------------------------- prompt cache fake */

const contextFake = {
  /** How many times M11 step 4 asked for an invalidation. */
  calls: 0,
  /** Optional trace hook, set per test. */
  hook: null,
  /** When set, `invalidateContextCache()` throws it (step 4 rollback path). */
  failure: null,
  invalidateContextCache() {
    contextFake.calls += 1;
    if (typeof contextFake.hook === "function") contextFake.hook();
    if (contextFake.failure) throw contextFake.failure;
  },
  reset() {
    contextFake.calls = 0;
    contextFake.hook = null;
    contextFake.failure = null;
  },
};

/* ----------------------------------------------------------- electron fake */

const electronApi = {
  ipcMain: {
    handle(channel, fn) {
      state.handlers.set(channel, fn);
    },
    removeHandler(channel) {
      state.handlers.delete(channel);
    },
  },
  BrowserWindow: {
    getAllWindows: () => state.windows,
    getFocusedWindow: () => null,
  },
  shell: { openPath: async () => "" },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
};

const SKILLS_DIR = path.resolve(__dirname, "..", "..", "electron", "skills") + path.sep;
const CONTEXT_MODULE = path.resolve(__dirname, "..", "..", "electron", "agent", "context.cjs");

function installStubs() {
  if (state.installed) return;
  state.originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return electronApi;
    // Any skills module that resolves to electron/agent/context.cjs gets the fake.
    if (
      typeof request === "string" &&
      request.endsWith("context.cjs") &&
      parent &&
      parent.filename &&
      parent.filename.startsWith(SKILLS_DIR) &&
      path.resolve(path.dirname(parent.filename), request) === CONTEXT_MODULE
    ) {
      return contextFake;
    }
    return state.originalLoad.call(this, request, parent, isMain);
  };
  state.installed = true;
}

let modules = null;

/** The real skills modules, loaded behind the two stubs above. */
function loadSkills() {
  if (modules) return modules;
  installStubs();
  modules = {
    index: require(path.join(ELECTRON_DIR, "skills", "index.cjs")),
    installer: require(path.join(ELECTRON_DIR, "skills", "skillsInstall.cjs")),
    store: require(path.join(ELECTRON_DIR, "skills", "skillsStore.cjs")),
    core: require(path.join(ELECTRON_DIR, "skills", "skillsCore.cjs")),
  };
  return modules;
}

/* ------------------------------------------------------------- ipc driving */

/** Register the handlers for one tmp userData folder and return the service. */
function openService(userDataPath) {
  const { index } = loadSkills();
  const service = index.createSkillsService({ userDataPath });
  service.register();
  return service;
}

function channels() {
  return Array.from(state.handlers.keys()).sort();
}

/** Call a channel the way `ipcMain.handle` would: (event, ...payload). */
async function call(channel, ...args) {
  const handler = state.handlers.get(channel);
  if (typeof handler !== "function") {
    throw new Error(`skills channel "${channel}" не зарегистрирован (есть: ${channels().join(", ")})`);
  }
  return handler(...args);
}

/** Fake `IpcMainInvokeEvent`; the lease is owned by `sender.id`. */
function event(ownerId = 1) {
  return { sender: { id: ownerId, send() {} } };
}

/** Collect `skills:progress` broadcasts (M9). */
function listenProgress() {
  state.windows.push({
    isDestroyed: () => false,
    webContents: {
      send(channel, payload) {
        state.progress.push({ channel, payload });
      },
    },
  });
}

function progressEvents() {
  return state.progress.map((item) => item.payload);
}

function clearProgress() {
  state.progress.length = 0;
}

/* ------------------------------------------------------------ tmp profile */

function tmpDir(prefix = "skills-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A brand-new "userData" folder — never the real profile. */
function tmpUserData(prefix = "skills-ud-") {
  return tmpDir(prefix);
}

function exists(target) {
  return fs.existsSync(target);
}

function listNames(dir) {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/* ---------------------------------------------------------------- fixtures */

const DEFAULT_DESCRIPTION = "Does exactly one thing when asked.";

/** Minimal valid SKILL.md (frontmatter + body), the shape skillsCore parses. */
function skillMarkdown(options = {}) {
  const name = typeof options.name === "string" ? options.name : "";
  const description =
    typeof options.description === "string" ? options.description : DEFAULT_DESCRIPTION;
  const body = typeof options.body === "string" ? options.body : "# Heading\n\nBody text.\n";
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`;
}

/** `<userData>/skills/<slug>/SKILL.md` on disk. */
function writeSkill(userDataPath, slug, options = {}) {
  const dir = path.join(userDataPath, "skills", slug);
  fs.mkdirSync(dir, { recursive: true });
  const text =
    typeof options.text === "string"
      ? options.text
      : skillMarkdown({
          name: typeof options.name === "string" ? options.name : slug,
          description: options.description,
          body: options.body,
        });
  const file = path.join(dir, SKILL_FILE);
  fs.writeFileSync(file, text, "utf8");
  return { dir, file, text };
}

function skillsDir(userDataPath) {
  return path.join(userDataPath, "skills");
}

function skillDir(userDataPath, slug) {
  return path.join(userDataPath, "skills", slug);
}

function quarantineRoot(userDataPath) {
  return path.join(userDataPath, "skills-quarantine");
}

function quarantineJobDir(userDataPath, jobId) {
  return path.join(userDataPath, "skills-quarantine", jobId);
}

function trashRoot(userDataPath) {
  return path.join(userDataPath, "skills-trash");
}

function backupRoot(userDataPath) {
  return path.join(userDataPath, "skills-backup");
}

function indexFile(userDataPath) {
  return path.join(userDataPath, "skills", "skills.json");
}

/** One index record in the exact v2 shape `normalizeMetaEntry` produces. */
function indexEntry(overrides = {}) {
  const entry = {
    enabled: true,
    sourceUrl: "",
    subpath: "",
    installedAt: "2026-01-02T03:04:05.000Z",
    contentHash: "a".repeat(64),
    lastCheckedAt: null,
    installKind: null,
    ...overrides,
  };
  return entry;
}

/** Write `skills.json` by hand (v2 unless `options.version` says otherwise). */
function writeIndex(userDataPath, entries, options = {}) {
  const file = indexFile(userDataPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const version = options.version === undefined ? 2 : options.version;
  fs.writeFileSync(file, `${JSON.stringify({ version, entries }, null, 2)}\n`, "utf8");
  return file;
}

/** Write `skills.json` with raw content (an unknown version, broken JSON, …). */
function writeRawIndex(userDataPath, payload) {
  const file = indexFile(userDataPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = typeof payload === "string" ? payload : `${JSON.stringify(payload, null, 2)}\n`;
  fs.writeFileSync(file, text, "utf8");
  return file;
}

/** Parsed `skills.json`, or `null` when the file does not exist. */
function readIndexJson(userDataPath) {
  const file = indexFile(userDataPath);
  if (!exists(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function readIndexEntries(userDataPath) {
  const json = readIndexJson(userDataPath);
  return json && json.entries && typeof json.entries === "object" ? json.entries : {};
}

/* ------------------------------------------------------------------ hashes */

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hashFile(file) {
  return sha256(fs.readFileSync(file));
}

/* ------------------------------------------------------------------ patches */

/**
 * Swap one function/method of a module (or of `fs.promises`) for the duration
 * of a test. `wrap(original)` must RETURN the replacement. Returns the undo
 * function — always call it in a `finally`.
 *
 * The replacement is installed with `defineProperty` first (works for plain
 * data properties and leaves the original descriptor shape intact) and falls
 * back to a plain assignment; if neither takes, it throws instead of letting a
 * test fail later for the wrong reason.
 */
function patch(target, key, wrap) {
  const original = target[key];
  const value = wrap(original);
  const descriptor = { value, writable: true, configurable: true, enumerable: true };
  let applied = false;
  try {
    Object.defineProperty(target, key, descriptor);
    applied = target[key] === value;
  } catch {
    try {
      target[key] = value;
      applied = target[key] === value;
    } catch {
      applied = false;
    }
  }
  if (!applied) throw new Error(`harness.patch: не удалось подменить "${key}"`);
  return () => {
    const originalDescriptor = {
      value: original,
      writable: true,
      configurable: true,
      enumerable: true,
    };
    try {
      Object.defineProperty(target, key, originalDescriptor);
    } catch {
      target[key] = original;
    }
  };
}

/* ------------------------------------------------------------------- clock */

/** Run `fn` with `Date.now()` shifted by `offsetMs` (lease expiry, A45). */
async function withFakeNow(offsetMs, fn) {
  const original = Date.now;
  const shifted = () => original() + offsetMs;
  Date.now = shifted;
  try {
    return await fn();
  } finally {
    Date.now = original;
  }
}

module.exports = {
  PROJECT_ROOT,
  ELECTRON_DIR,
  SKILL_FILE,
  contextFake,
  electronApi,
  loadSkills,
  openService,
  channels,
  call,
  event,
  listenProgress,
  progressEvents,
  clearProgress,
  tmpDir,
  tmpUserData,
  exists,
  listNames,
  skillMarkdown,
  writeSkill,
  skillsDir,
  skillDir,
  quarantineRoot,
  quarantineJobDir,
  trashRoot,
  backupRoot,
  indexFile,
  indexEntry,
  writeIndex,
  writeRawIndex,
  readIndexJson,
  readIndexEntries,
  sha256,
  hashFile,
  patch,
  withFakeNow,
};
