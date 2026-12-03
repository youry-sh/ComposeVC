const fs = require("fs");
const path = require("path");
const lsp = require("../lsp/index.cjs");
const fileBackup = require("../system/fileBackup.cjs");

module.exports = {
  name: "create_file",
  description:
      "Create a NEW file only. Does NOT overwrite or replace existing files (EEXIST if path exists). " +
      "Creates parent directories as needed. " +
      "Before create the project history records that the file did not exist, so «История» can undo the creation. " +
      "To change an existing file you MUST use edit_file (read_file first, then old_string → new_string). " +
      "Never call create_file on a path that already exists. " +
      "The result carries `diagnostics` (errors/warnings of the new file from its language checker); if errors > 0, fix them right away with edit_file.",
  isReadOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Absolute path of the file to create" },
      content: { type: "string", description: "Initial file content" },
    },
    required: ["path"],
  },
  async execute(input, context = {}) {
    const filePath = input.path;
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new Error("create_file requires a 'path' string.");
    }

    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });

    try {
      await fs.promises.writeFile(filePath, input.content ?? "", { flag: "wx" });
    } catch (error) {
      if (error && (error.code === "EEXIST" || error.code === "EISDIR")) {
        throw new Error(
          `EEXIST: file already exists, open '${filePath}'. ` +
            `create_file only creates NEW files. To change an existing file use edit_file ` +
            `(read_file first, then edit_file with a unique old_string → new_string). ` +
            `Do not retry create_file on this path.`
        );
      }
      throw error;
    }

    // Snapshot the just-created content so restore_backup can revive it if deleted later.
    let backup = null;
    try {
      const projectRoot = fileBackup.resolveProjectRoot(filePath, context.rootPath);
      if (projectRoot) {
        backup = await fileBackup.backupFileBeforeWrite(projectRoot, filePath, {
          reason: "create_file",
        });
      }
    } catch (err) {
      console.warn("fileBackup after create_file failed:", err?.message || err);
    }

    const diagnostics = await lsp.diagnoseFile(filePath, input.content ?? "", { rootPath: context.rootPath });

    return {
      path: filePath,
      bytesWritten: Buffer.byteLength(input.content ?? "", "utf8"),
      created: true,
      backup: backup
        ? { id: backup.id, path: backup.path, createdAt: backup.createdAt }
        : null,
      ...(diagnostics ? { diagnostics } : {}),
    };
  },
};
