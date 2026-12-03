const { fs, path } = require("./00-requires.cjs");
const { ignoredNames } = require("./append-crash-log.cjs");
const { getLanguage } = require("./normalize-provider-config.cjs");


async function buildTree(rootPath, currentPath = rootPath, depth = 0) {
  const stat = await fs.promises.stat(currentPath);
  const name = path.basename(currentPath);
  const node = {
    id: currentPath,
    name,
    path: currentPath,
    type: stat.isDirectory() ? "folder" : "file",
  };

  if (stat.isDirectory()) {
    if (depth > 5) {
      node.children = [];
      return node;
    }

    let dirents;
    try {
      dirents = await fs.promises.readdir(currentPath, { withFileTypes: true });
    } catch {
      node.children = [];
      return node;
    }

    const entries = dirents
      .filter((entry) => !ignoredNames.has(entry.name) && !entry.name.startsWith("."))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) {
          return a.isDirectory() ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      })
      .slice(0, 250);

    node.children = await Promise.all(
      entries.map((entry) => buildTree(rootPath, path.join(currentPath, entry.name), depth + 1))
    );
  } else {
    node.language = getLanguage(currentPath);
  }

  return node;
}


function fuzzyScore(value, query) {
  const source = value.toLowerCase();
  const target = query.toLowerCase();
  if (!target) return 1;
  if (source.includes(target)) return 100 + target.length / Math.max(source.length, 1);

  let score = 0;
  let targetIndex = 0;
  let streak = 0;

  for (let i = 0; i < source.length && targetIndex < target.length; i += 1) {
    if (source[i] === target[targetIndex]) {
      streak += 1;
      score += 3 + streak;
      targetIndex += 1;
    } else {
      streak = 0;
    }
  }

  return targetIndex === target.length ? score - source.length * 0.01 : 0;
}


async function collectFiles(rootPath, currentPath = rootPath, depth = 0, files = []) {
  if (depth > 10 || files.length > 1500) return files;

  const entries = await fs.promises.readdir(currentPath, { withFileTypes: true });
  for (const entry of entries) {
    if (ignoredNames.has(entry.name) || entry.name.startsWith(".")) continue;

    const entryPath = path.join(currentPath, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(rootPath, entryPath, depth + 1, files);
    } else if (entry.isFile()) {
      files.push(entryPath);
    }
  }

  return files;
}
module.exports = { buildTree, fuzzyScore, collectFiles };
