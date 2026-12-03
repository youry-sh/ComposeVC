"use strict";

const fs = require("fs");
const path = require("path");
// Agent instructions are English-only by design (the agent still replies in the user's language).
const { SECTIONS: s } = require("./sections.cjs");

const repoCheckCache = new Map();

function isComposeVcRepo(rootPath, projectName) {
  const nameLower = String(projectName || "").trim().toLowerCase();
  if (nameLower === "composevc" || nameLower === "composevc-source") return true;
  if (!rootPath || typeof rootPath !== "string") return false;
  const key = rootPath.trim();
  if (repoCheckCache.has(key)) return repoCheckCache.get(key);

  let detected = false;
  try {
    const pkgPath = path.join(key, "package.json");
    if (fs.existsSync(pkgPath)) {
      const raw = fs.readFileSync(pkgPath, "utf8");
      const pkg = JSON.parse(raw);
      if (typeof pkg?.name === "string" && pkg.name.toLowerCase().includes("composevc")) {
        detected = true;
      }
    }
  } catch {
    /* ignore */
  }
  repoCheckCache.set(key, detected);
  return detected;
}

function assembleCoreBlocks({
  role = "main",
  hasProject = true,
  isComposeVc = false,
  excludeTools = [],
} = {}) {
  const excluded = new Set(Array.isArray(excludeTools) ? excludeTools : []);

  const blocks = [
    s.agentRoles[role] || s.agentRoles.main,
    s.core,
    s.execution,
    s.recovery,
  ];

  const codingDisabled = excluded.has("read_file") && excluded.has("edit_file") && excluded.has("create_file");
  if ((hasProject || role !== "worker") && !codingDisabled) {
    blocks.push(s.coding);
  }

  const memoryDisabled = excluded.has("memory_search") && excluded.has("memory_write");
  if (!memoryDisabled) {
    blocks.push(s.memory);
  }

  const subagentsDisabled = excluded.has("spawn_subagent") && excluded.has("spawn_subagent_batch");
  if (role === "main" && !subagentsDisabled) {
    blocks.push(s.multiAgent);
  }

  if (isComposeVc && role !== "worker") {
    blocks.push(s.composevcStandard);
  }

  if (role === "main" && s.reporting) {
    blocks.push(s.reporting);
  }

  blocks.push(
    `Today's date: ${new Date().toISOString().slice(0, 10)}.`
  );

  return blocks.filter(Boolean);
}

function assembleSubagentPrompt({ mode = "explore", rootPath = null, projectName = null } = {}) {
  const role = mode === "general" || mode === "worker" ? mode : "explore";
  const isComposeVc = isComposeVcRepo(rootPath, projectName);

  const blocks = assembleCoreBlocks({
    role,
    hasProject: Boolean(rootPath),
    isComposeVc: role === "general" && isComposeVc,
    excludeTools: role === "explore" ? ["edit_file", "create_file", "spawn_subagent", "spawn_subagent_batch"] : ["spawn_subagent", "spawn_subagent_batch"],
  });

  if (rootPath) {
    const label = projectName || path.basename(rootPath);
    blocks.push(
      `Open project: ${label} (${rootPath})`
    );
  }

  return blocks.join("\n\n");
}

module.exports = {
  isComposeVcRepo,
  assembleCoreBlocks,
  assembleSubagentPrompt,
};
