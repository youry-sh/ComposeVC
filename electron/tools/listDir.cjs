const fs = require("fs");
const path = require("path");

const ignoredNames = new Set(["node_modules", ".git", "dist", "build", ".next", ".vite", "coverage"]);

module.exports = {
  name: "list_dir",
  description: "List files and folders inside a directory (non-recursive).",
  isReadOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Absolute path of the directory to list" },
    },
    required: ["path"],
  },
  async execute(input) {
    const dirPath = typeof input?.path === "string" ? input.path.trim() : "";
    if (!dirPath) {
      throw new Error("list_dir requires a 'path' string (absolute directory path).");
    }
    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch (error) {
      // A bare ENOENT/ENOTDIR leaked Node's internal message instead of telling
      // the caller what is wrong with the requested path.
      if (error?.code === "ENOENT") throw new Error(`Directory does not exist: ${dirPath}`);
      if (error?.code === "ENOTDIR") throw new Error(`Not a directory: ${dirPath}`);
      if (error?.code === "EACCES" || error?.code === "EPERM") {
        throw new Error(`Permission denied: ${dirPath}`);
      }
      throw error;
    }

    // `isDirectory()` is false for symlinks, so a linked folder was reported as a
    // plain file and the caller then tried to read_file a directory.
    const isFolder = async (entry) => {
      if (entry.isDirectory()) return true;
      if (!entry.isSymbolicLink()) return false;
      try {
        const stat = await fs.promises.stat(path.join(dirPath, entry.name));
        return stat.isDirectory();
      } catch {
        return false;
      }
    };

    const items = [];
    for (const entry of entries) {
      if (ignoredNames.has(entry.name) || entry.name.startsWith(".")) continue;
      const folder = await isFolder(entry);
      items.push({
        name: entry.name,
        type: folder ? "folder" : "file",
        path: path.join(dirPath, entry.name),
      });
    }
    items.sort((a, b) => {
      if ((a.type === "folder") !== (b.type === "folder")) return a.type === "folder" ? -1 : 1;
      // Natural order keeps "v2" before "v10" in numbered folders.
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    });

    return { path: dirPath, entries: items };
  },
};
