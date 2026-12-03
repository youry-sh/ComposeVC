import type { SkillTreeNode } from "./skill-summary";


export const formatSkillBytes = (bytes?: number): string => {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};


/** Accepts the ISO string the installer writes and a numeric timestamp. */
export const formatSkillDate = (value?: string | number): string => {
  if (value === undefined || value === null || value === "") return "—";
  const date = typeof value === "number" ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "2-digit" });
};


/** `<skills root>/<slug>` using whatever separator the reported root already uses. */
export const joinSkillPath = (root: string, slug: string): string => {
  const base = (root || "").replace(/[\\/]+$/, "");
  if (!base || !slug) return base || "";
  const separator = base.includes("\\") && !base.includes("/") ? "\\" : "/";
  return `${base}${separator}${slug}`;
};


/**
 * Split a SKILL.md into YAML frontmatter and body. The skill cards render the
 * body only — a raw `---` block at the top of a Markdown view reads as a broken
 * horizontal rule, not metadata.
 */
export const splitFrontmatter = (markdown: string): { frontmatter: string; body: string } => {
  const text = (markdown || "").replace(/^\uFEFF/, "");
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { frontmatter: "", body: text };
  return {
    frontmatter: match[1].replace(/\s+$/, ""),
    body: text.slice(match[0].length).replace(/^\r?\n+/, ""),
  };
};


const isFolderType = (value: unknown): boolean =>
  value === "folder" || value === "dir" || value === "directory";


const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");


const basename = (value: string): string => {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
};


export const isSkillMarkdownName = (name: string): boolean => /^skill\.md$/i.test(name);


/** SKILL.md first, then folders, then files — alphabetical inside each group. */
export const sortSkillTree = (nodes: SkillTreeNode[]): SkillTreeNode[] =>
  nodes.slice().sort((a, b) => {
    const skillRank = Number(isSkillMarkdownName(b.name)) - Number(isSkillMarkdownName(a.name));
    if (skillRank !== 0) return skillRank;
    const folderRank = Number(b.type === "folder") - Number(a.type === "folder");
    if (folderRank !== 0) return folderRank;
    return a.name.localeCompare(b.name);
  });


/**
 * Turn the tree payload into typed nodes. Tolerates: a bare array, missing
 * `path` (rebuilt from the parent), `dir`/`directory` type aliases, `size` on
 * files and `truncated` markers. The root of a skill tree keeps path "" — the
 * backend addresses files relative to the skill folder.
 */
export const normalizeSkillTree = (
  node: unknown,
  parentPath = "",
  isRoot = true
): SkillTreeNode | null => {
  if (Array.isArray(node)) {
    const children = node
      .map((child) => normalizeSkillTree(child, parentPath, false))
      .filter((child): child is SkillTreeNode => Boolean(child));
    if (!children.length) return null;
    return { name: "", path: parentPath, type: "folder", children: sortSkillTree(children) };
  }
  if (!node || typeof node !== "object") return null;

  const raw = node as Record<string, unknown>;
  const rawPath = textOf(raw.path);
  const name = textOf(raw.name) || basename(rawPath);
  const path = rawPath || (isRoot ? "" : parentPath ? `${parentPath}/${name}` : name);
  const rawChildren = Array.isArray(raw.children) ? raw.children : [];
  const children = rawChildren
    .map((child) => normalizeSkillTree(child, path, false))
    .filter((child): child is SkillTreeNode => Boolean(child));
  const type: SkillTreeNode["type"] =
    isFolderType(raw.type) || children.length > 0 ? "folder" : "file";
  const size = typeof raw.size === "number" && Number.isFinite(raw.size) ? raw.size : undefined;

  if (!name && !children.length) return null;
  return {
    name: name || basename(path) || "skill",
    path,
    type,
    ...(typeof size === "number" ? { size } : {}),
    ...(raw.truncated === true ? { truncated: true } : {}),
    ...(children.length ? { children: sortSkillTree(children) } : {}),
  };
};
export { isFolderType, textOf, basename };
