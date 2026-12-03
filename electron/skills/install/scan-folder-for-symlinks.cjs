const { path } = require("./00-requires.cjs");
const { MAX_TREE_NODES, skillError, fsp, MAX_TREE_DEPTH } = require("./fsp.cjs");
const { realDirOrThrow } = require("./require-user-data.cjs");
const { SKIP_DIRECTORIES } = require("./is-insecure-http-url.cjs");


/**
 * Walk the source folder with `lstat` semantics (M10): symlinks are rejected,
 * the walk is bounded by MAX_TREE_DEPTH / MAX_TREE_NODES.
 */
async function scanFolderForSymlinks(sourceRoot) {
  const rootReal = await realDirOrThrow(sourceRoot, "Папка для импорта недоступна");
  const stack = [{ dir: rootReal, rel: "", depth: 0 }];
  let nodes = 0;

  const countNode = (rel) => {
    nodes += 1;
    if (nodes > MAX_TREE_NODES) {
      throw skillError("TOO_MANY_NODES", `В папке больше ${MAX_TREE_NODES} узлов`, {
        field: "path",
        value: rel,
        expected: MAX_TREE_NODES,
      });
    }
  };

  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(current.dir, { withFileTypes: true });
    } catch (error) {
      throw skillError(
        "IO_ERROR",
        `Не удалось прочитать "${current.rel || "."}": ${error?.message || error}`,
        { field: "path", value: current.rel || "." }
      );
    }
    for (const entry of entries) {
      const rel = current.rel ? `${current.rel}/${entry.name}` : entry.name;
      // `withFileTypes` uses lstat: a symlink is never followed here.
      if (entry.isSymbolicLink()) {
        throw skillError("INVALID_PATH", `Символические ссылки не поддерживаются: ${rel}`, {
          field: "path",
          value: rel,
          expected: "обычный файл или папка",
        });
      }
      if (entry.isDirectory()) {
        if (SKIP_DIRECTORIES.has(entry.name)) continue;
        countNode(rel);
        if (current.depth + 1 > MAX_TREE_DEPTH) {
          throw skillError("TOO_DEEP", `Папка глубже ${MAX_TREE_DEPTH} уровней: ${rel}`, {
            field: "path",
            value: rel,
            expected: MAX_TREE_DEPTH,
          });
        }
        stack.push({ dir: path.join(current.dir, entry.name), rel, depth: current.depth + 1 });
        continue;
      }
      if (entry.isFile()) countNode(rel);
      // Sockets / FIFOs are ignored: they cannot be copied meaningfully.
    }
  }
  return rootReal;
}


/** Copy the (already vetted) folder into the quarantine. */
async function copyFolder(sourceRoot, destDir) {
  await fsp.rm(destDir, { recursive: true, force: true }).catch(() => undefined);
  try {
    await fsp.cp(sourceRoot, destDir, {
      recursive: true,
      force: false,
      errorOnExist: true,
      dereference: false,
      filter: (src) => {
        if (path.resolve(src) === path.resolve(sourceRoot)) return true;
        return !SKIP_DIRECTORIES.has(path.basename(src));
      },
    });
  } catch (error) {
    throw skillError("IO_ERROR", `Не удалось скопировать папку: ${error?.message || error}`, {
      field: "path",
      value: sourceRoot,
      reason: "copy-failed",
    });
  }
}
module.exports = { scanFolderForSymlinks, copyFolder };
