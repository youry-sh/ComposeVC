const { fs, path } = require("./00-requires.cjs");
const { MAX_TREE_DEPTH, MAX_TREE_NODES, requireSlug, skillsMetaPath } = require("./store-version.cjs");
const { withIndexLock } = require("./format-bytes.cjs");
const { persistIndex } = require("./write-file-atomic-sync.cjs");
const { ensureWritable, readIndexFile } = require("./migrate-index-file.cjs");
const { requireSkillDir, toBoolean } = require("./write-meta.cjs");
const { buildSummary } = require("./build-summary.cjs");
const { sortEntries } = require("./read-skill-file.cjs");


function buildDirNode(absDir, relPath, name, depth, state, slug) {
  const node = {
    id: relPath || slug,
    name: name || slug,
    type: "folder",
    path: relPath,
  };
  if (depth >= MAX_TREE_DEPTH) {
    // Report the cut only when something was actually left below.
    try {
      const hidden = fs.readdirSync(absDir).filter((entry) => entry !== ".git");
      if (hidden.length > 0) state.truncated = true;
    } catch {
      /* unreadable folder: nothing to report */
    }
    return node;
  }

  let entries;
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  entries.sort(sortEntries);

  const children = [];
  for (const entry of entries) {
    if (state.count >= MAX_TREE_NODES) {
      state.truncated = true;
      break;
    }
    if (entry.name === ".git") continue;
    const childRel = relPath ? `${relPath}/${entry.name}` : entry.name;
    const childAbs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      state.count += 1;
      children.push(buildDirNode(childAbs, childRel, entry.name, depth + 1, state, slug));
      continue;
    }
    if (!entry.isFile()) continue;
    state.count += 1;
    let size = 0;
    try {
      size = fs.statSync(childAbs).size;
    } catch {
      size = 0;
    }
    children.push({ id: childRel, name: entry.name, type: "file", path: childRel, size });
  }
  node.children = children;
  return node;
}


/**
 * File tree of a skill: depth ≤ 5, ≤ 500 nodes, `.git` and symlinks skipped.
 * The returned node is compatible with the renderer's `FileNode` shape
 * (`id`, `name`, `type: "file" | "folder"`, `path`, `children`) plus `size`.
 */
function skillTree(userDataPath, slug) {
  const safe = requireSlug(slug);
  const dir = requireSkillDir(userDataPath, safe);
  const state = { count: 0, truncated: false };
  const root = buildDirNode(dir, "", safe, 0, state, safe);
  if (state.truncated) root.truncated = true;
  return root;
}


/** Enable/disable one skill; writes `skills.json` and returns the summary. */
function setEnabledUnlocked(userDataPath, slug, enabled) {
  const safe = requireSlug(slug);
  requireSkillDir(userDataPath, safe);
  const metaFile = skillsMetaPath(userDataPath);
  // Read *before* writing: in read-only mode the toggle must fail before any
  // part of the index is touched.
  const meta = ensureWritable(readIndexFile(metaFile));
  const current = meta.entries[safe] || {};
  const next = {
    ...current,
    enabled: toBoolean(enabled, current.enabled !== false),
  };
  meta.entries[safe] = next;
  persistIndex(metaFile, meta);
  return buildSummary(userDataPath, safe, next);
}


function setEnabled(userDataPath, slug, enabled) {
  return withIndexLock(userDataPath, () => setEnabledUnlocked(userDataPath, slug, enabled));
}
module.exports = { buildDirNode, skillTree, setEnabledUnlocked, setEnabled };
