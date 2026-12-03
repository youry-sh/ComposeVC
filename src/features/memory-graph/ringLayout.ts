import type { GlobalMemoryGraph, GlobalMemoryGraphNode } from "../../types";

/**
 * Ring layout for the memory graph (radial dendrogram):
 * every record (leaf) sits on one outer ring, grouped by section and folder with
 * small gaps between groups; section hubs float inside the disk, folders sit in
 * between by depth, and branches sweep from hub to ring. Positions depend only on
 * the tree, so the picture stays put as memory grows.
 */

export type RingNode = GlobalMemoryGraphNode & {
  angle: number;
  a0: number;
  a1: number;
  radius: number;
  x: number;
  y: number;
  depth: number;
  height: number;
  section: string;
  color: string;
  parentNode: RingNode | null;
  children: RingNode[];
  isLeaf: boolean;
  /** Squares in the volume band outside the ring (log of the record count). */
  band: number;
};

export type RingSection = { id: string; label: string; color: string; count: number };

export type Ring = {
  root: RingNode;
  nodes: RingNode[];
  leaves: RingNode[];
  hubs: RingNode[];
  /** Depth-2 branches: each gets a faint wedge behind it. */
  branches: RingNode[];
  R: number;
  hubR: number;
  step: number;
  sq: number;
  bandStep: number;
  labelR: number;
  related: Map<RingNode, Set<RingNode>>;
  tags: Map<RingNode, string[]>;
  sections: RingSection[];
};

export const SECTION_META: Record<string, { label: string; color: string }> = {
  topics: { label: "Темы", color: "#d4b062" },
  journal: { label: "Журнал", color: "#e0895a" },
  turns: { label: "Ходы", color: "#8ea6d0" },
  digests: { label: "Дайджесты", color: "#a994d4" },
  chats: { label: "Чаты", color: "#79b8a8" },
};
const SECTION_ORDER = Object.keys(SECTION_META);
const FALLBACK_COLOR = "#a9a9a6";

export const KIND_COLORS: Record<string, string> = {
  mistake: "#e07a6e",
  fix: "#8fbf9a",
  lesson: "#d4b062",
  preference: "#a994d4",
  decision: "#8ea6d0",
  fact: "#b9b9b6",
  action: "#e0895a",
  change: "#e39b6a",
  todo: "#d9b25a",
  turn: "#8ea6d0",
  note: "#a9a9a6",
};

export const BAND_MAX = 9;
const SECTION_GAP = 3; // in leaf units
const FOLDER_GAP = 0.8;
const UNIT_ARC = 13; // world units of ring arc per leaf

export const sectionMeta = (id: string) => SECTION_META[id] ?? { label: id, color: FALLBACK_COLOR };

export function buildRing(graph: GlobalMemoryGraph): Ring | null {
  const byId = new Map<string, RingNode>();
  for (const n of graph.nodes) {
    if (n.type === "tag") continue;
    byId.set(n.id, {
      ...n,
      angle: 0, a0: 0, a1: 0, radius: 0, x: 0, y: 0, depth: 0, height: 0,
      section: "", color: FALLBACK_COLOR, parentNode: null, children: [], isLeaf: false, band: 0,
    });
  }
  const root = byId.get("/");
  if (!root) return null;
  for (const node of byId.values()) {
    if (node === root) continue;
    const parent = (node.parent ? byId.get(node.parent) : undefined) ?? root;
    node.parentNode = parent;
    parent.children.push(node);
  }
  const rank = (id: string) => {
    const i = SECTION_ORDER.indexOf(id);
    return i < 0 ? SECTION_ORDER.length : i;
  };
  root.children.sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
  for (const node of byId.values()) if (node !== root) node.children.sort((a, b) => a.label.localeCompare(b.label));

  const leaves: RingNode[] = [];
  const walk = (node: RingNode, depth: number, section: string) => {
    node.depth = depth;
    node.section = section;
    node.color = sectionMeta(section).color;
    if (node !== root && !node.children.length) {
      node.isLeaf = true;
      leaves.push(node);
      return;
    }
    for (const child of node.children) walk(child, depth + 1, depth === 0 ? child.label : section);
  };
  walk(root, 0, "");
  if (!leaves.length) return null;

  // Angular units: one per leaf, plus gaps between sections and between folders.
  const branchOf = (node: RingNode) => {
    let n = node;
    while (n.parentNode && n.depth > 2) n = n.parentNode;
    return n;
  };
  let units = 0;
  const unitAt: number[] = [];
  leaves.forEach((leaf, i) => {
    if (i > 0) {
      const prev = leaves[i - 1];
      if (prev.section !== leaf.section) units += SECTION_GAP;
      else if (branchOf(prev) !== branchOf(leaf)) units += FOLDER_GAP;
    }
    unitAt.push(units + 0.5);
    units += 1;
  });
  units += leaves[0].section !== leaves[leaves.length - 1].section ? SECTION_GAP : FOLDER_GAP;
  const step = (Math.PI * 2) / units;
  const R = Math.max(300, (units * UNIT_ARC) / (Math.PI * 2));
  const hubR = R * 0.34;
  leaves.forEach((leaf, i) => {
    leaf.angle = -Math.PI / 2 + unitAt[i] * step;
    leaf.a0 = leaf.angle;
    leaf.a1 = leaf.angle;
    leaf.radius = R;
  });

  // Inner nodes: centred over their leaves; radius by depth vs. remaining height,
  // so hubs sit at hubR and every branch reaches the ring.
  const measure = (node: RingNode) => {
    if (node.isLeaf) return;
    let a0 = Infinity;
    let a1 = -Infinity;
    let h = 0;
    for (const child of node.children) {
      measure(child);
      a0 = Math.min(a0, child.a0);
      a1 = Math.max(a1, child.a1);
      h = Math.max(h, child.height + 1);
    }
    node.a0 = a0;
    node.a1 = a1;
    node.height = h;
    node.angle = (a0 + a1) / 2;
    node.radius = node === root ? 0 : R - ((R - hubR) * h) / (h + node.depth - 1);
  };
  measure(root);

  const nodes = [...byId.values()];
  for (const n of nodes) {
    n.x = Math.cos(n.angle) * n.radius;
    n.y = Math.sin(n.angle) * n.radius;
  }
  const sq = Math.max(2.2, Math.min(6, step * R * 0.62));
  const bandStep = sq * 1.3;
  for (const leaf of leaves) {
    leaf.band = Math.min(BAND_MAX, 1 + Math.round(Math.log2(1 + Math.max(1, leaf.weight || 1)) * 1.2));
  }

  // Relations between records: chunk ↔ chat it came from, chunks sharing a tag.
  const related = new Map<RingNode, Set<RingNode>>();
  const relate = (a: RingNode, b: RingNode) => {
    if (a === b) return;
    let set = related.get(a);
    if (!set) {
      set = new Set();
      related.set(a, set);
    }
    set.add(b);
  };
  const tagLabel = new Map(graph.nodes.filter((n) => n.type === "tag").map((n) => [n.id, n.label]));
  const tagMembers = new Map<string, RingNode[]>();
  const tags = new Map<RingNode, string[]>();
  for (const link of graph.links) {
    const a = byId.get(link.a);
    if (!a?.isLeaf) continue;
    if (link.type === "chat") {
      const b = byId.get(link.b);
      if (b?.isLeaf) {
        relate(a, b);
        relate(b, a);
      }
      continue;
    }
    const members = tagMembers.get(link.b) ?? [];
    members.push(a);
    tagMembers.set(link.b, members);
    const list = tags.get(a) ?? [];
    list.push(tagLabel.get(link.b) ?? link.b);
    tags.set(a, list);
  }
  for (const members of tagMembers.values()) {
    if (members.length > 40) continue;
    for (const a of members) for (const b of members) relate(a, b);
  }

  return {
    root,
    nodes,
    leaves,
    hubs: root.children.filter((c) => !c.isLeaf),
    branches: nodes.filter((n) => n.depth === 2),
    R,
    hubR,
    step,
    sq,
    bandStep,
    labelR: R + 8 + BAND_MAX * bandStep + 8,
    related,
    tags,
    sections: root.children.map((c) => ({
      id: c.label,
      ...sectionMeta(c.label),
      count: leaves.filter((l) => l.section === c.label).length,
    })),
  };
}

/** Control points of a branch: sweeps out along the parent's angle, lands along the child's. */
export function edgeControls(p: RingNode, c: RingNode): [number, number, number, number] {
  const m = (p.radius + c.radius) / 2;
  return [Math.cos(p.angle) * m, Math.sin(p.angle) * m, Math.cos(c.angle) * m, Math.sin(c.angle) * m];
}
