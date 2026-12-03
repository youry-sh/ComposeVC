const { path, app, fs, dialog } = require("./00-requires.cjs");
const p01 = require("./app-root-path.cjs");


/** Persistent crash log next to project + in userData (survives when bat/console closes). */
function appendCrashLog(kind, error) {
  const lines = [
    "",
    `========== ${new Date().toISOString()} [${kind}] ==========`,
    String(error?.stack || error?.message || error),
    "",
  ];
  const text = lines.join("\n");
  console.error(text);
  const targets = [
    path.join(p01.appRootPath, "crash.log"),
    path.join(app.getPath("userData"), "crash.log"),
  ];
  for (const file of targets) {
    fs.promises.appendFile(file, text, "utf8").catch(() => {});
  }
  return targets[0];
}


process.on("uncaughtException", (error) => {
  const logPath = appendCrashLog("uncaughtException", error);
  try {
    dialog.showErrorBox(
      "ComposeVC crash (main process)",
      `${error?.message || error}\n\nSaved to:\n${logPath}\n\n(Also userData/crash.log)`
    );
  } catch {
    /* */
  }
});


process.on("unhandledRejection", (reason) => {
  appendCrashLog("unhandledRejection", reason instanceof Error ? reason : new Error(String(reason)));
});


const ignoredNames = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".vite",
  "coverage",
]);


const searchableExtensions = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".json",
  ".html",
  ".css",
  ".scss",
  ".md",
  ".txt",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".cpp",
  ".c",
  ".cs",
  ".php",
  ".rb",
  ".yaml",
  ".yml",
  ".xml",
  ".sql",
]);


const imageMimeTypes = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
};


const audioMimeTypes = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".opus": "audio/opus",
  ".webm": "audio/webm",
};


function getMediaMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return imageMimeTypes[ext] || audioMimeTypes[ext] || null;
}
exports.appendCrashLog = appendCrashLog;
exports.ignoredNames = ignoredNames;
exports.searchableExtensions = searchableExtensions;
exports.imageMimeTypes = imageMimeTypes;
exports.audioMimeTypes = audioMimeTypes;
exports.getMediaMimeType = getMediaMimeType;
