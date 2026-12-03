const { fs, path } = require("./00-requires.cjs");
const { rootOf, toPosix, historyRootOf } = require("./root-folder.cjs");
const { oneLine } = require("./normalize-settings.cjs");


// ── enumerating ───────────────────────────────────────────────────────────

function walkFiles(dir, accept, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, accept, out);
    else if (entry.isFile() && accept(entry.name)) out.push(full);
  }
  return out;
}


const normFolder = (value) =>
  String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();


/** Every memory chunk (newest first), optionally under a folder prefix. */
function memoryFiles(userDataPath, folder = "") {
  const root = rootOf(userDataPath);
  const prefix = normFolder(folder);
  const start = prefix ? path.join(root, ...prefix.split("/")) : root;
  let files;
  try {
    files = fs.statSync(start).isFile() ? [start] : walkFiles(start, (name) => name.endsWith(".md"));
  } catch {
    files = [];
  }
  return files
    .map((file) => {
      let stat = null;
      try {
        stat = fs.statSync(file);
      } catch {
        /* vanished */
      }
      return { file, rel: toPosix(path.relative(root, file)), mtime: stat ? Math.floor(stat.mtimeMs) : 0, size: stat ? stat.size : 0 };
    })
    .filter((item) => item.rel !== "README.md")
    .sort((a, b) => b.mtime - a.mtime || (a.rel < b.rel ? 1 : -1));
}


function chatFiles(userDataPath, projectKey = "") {
  const root = historyRootOf(userDataPath);
  let projects = [];
  try {
    projects = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  } catch {
    return [];
  }
  const out = [];
  for (const project of projects) {
    if (projectKey && project.name !== projectKey) continue;
    const dir = path.join(root, project.name, "sessions");
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith(".json") || name.endsWith(".tmp")) continue;
      const file = path.join(dir, name);
      let stat = null;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      out.push({ file, project: project.name, sessionId: name.slice(0, -5), mtime: Math.floor(stat.mtimeMs), size: stat.size });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}


// ── chat transcripts ──────────────────────────────────────────────────────

function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part && typeof part.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}


function messageText(message, withTools) {
  if (!message || typeof message !== "object") return "";
  if (message.role === "tool" && !withTools) return "";
  let text = contentText(message.content);
  if (withTools && Array.isArray(message.toolCalls) && message.toolCalls.length) {
    const calls = message.toolCalls
      .map((call) => `${call?.name || "tool"}(${oneLine(JSON.stringify(call?.input || {}), 300)})`)
      .join("; ");
    text = `${text}\n[tool calls] ${calls}`;
  }
  return text;
}
module.exports = { walkFiles, normFolder, memoryFiles, chatFiles, contentText, messageText };
