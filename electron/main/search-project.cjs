const __cvcFile = require("node:path").resolve(__dirname, "../main.cjs");
const __cvcDir = require("node:path").dirname(__cvcFile);
const { path, fs } = require("./00-requires.cjs");
const { appIconIcoPath, appIconPngPath } = require("./app-root-path.cjs");
const { searchableExtensions } = require("./append-crash-log.cjs");
const { collectFiles, fuzzyScore } = require("./build-tree.cjs");


async function searchProject(rootPath, query) {
  if (!rootPath) return [];

  const normalizedQuery = query.trim().toLowerCase();
  const files = await collectFiles(rootPath);
  const results = [];

  for (const filePath of files) {
    const relativePath = path.relative(rootPath, filePath);
    const name = path.basename(filePath);
    const pathScore = fuzzyScore(relativePath, normalizedQuery);

    if (!normalizedQuery || pathScore > 0) {
      results.push({
        id: `${filePath}:file`,
        type: "file",
        name,
        path: filePath,
        relativePath,
        line: 0,
        preview: relativePath,
        score: pathScore,
      });
    }

    const ext = path.extname(filePath).toLowerCase();
    if (!normalizedQuery || !searchableExtensions.has(ext)) continue;

    try {
      const stat = await fs.promises.stat(filePath);
      if (stat.size > 1024 * 1024) continue;

      const content = await fs.promises.readFile(filePath, "utf8");
      const lines = content.split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const lineIndex = line.toLowerCase().indexOf(normalizedQuery);
        if (lineIndex === -1) continue;

        results.push({
          id: `${filePath}:${index + 1}:${lineIndex}`,
          type: "content",
          name,
          path: filePath,
          relativePath,
          line: index + 1,
          preview: line.trim().slice(0, 180),
          score: 200 + normalizedQuery.length - Math.min(index, 50) * 0.1,
        });

        if (results.length > 250) break;
      }
    } catch {
      continue;
    }
  }

  return results
    .sort((a, b) => b.score - a.score || a.relativePath.localeCompare(b.relativePath))
    .slice(0, 80);
}


/**
 * Windows taskbar / alt-tab need a real multi-resolution .ico path when possible.
 * nativeImage from a single-size ico often looks blank/blurry in the taskbar when
 * launching unpackaged `electron .` via start.bat.
 */
let cachedIconPath = null;

function getAppIconPath() {
  if (cachedIconPath) return cachedIconPath;
  try {
    if (fs.existsSync(appIconIcoPath)) {
      cachedIconPath = appIconIcoPath;
      return cachedIconPath;
    }
  } catch {
    /* ignore */
  }
  try {
    if (fs.existsSync(appIconPngPath)) {
      cachedIconPath = appIconPngPath;
      return cachedIconPath;
    }
  } catch {
    /* ignore */
  }
  // Fallback: logo/Compose.jpg directly
  try {
    const jpgFallback = path.join(__cvcDir, "..", "logo", "Compose.jpg");
    if (fs.existsSync(jpgFallback)) {
      cachedIconPath = jpgFallback;
      return cachedIconPath;
    }
  } catch {
    /* ignore */
  }
  cachedIconPath = null;
  return null;
}


let cachedAppIcon = null;
module.exports = { searchProject, cachedIconPath, getAppIconPath, cachedAppIcon };
