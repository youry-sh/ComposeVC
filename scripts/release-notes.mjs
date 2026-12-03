#!/usr/bin/env node
// Turns release notes into readable Markdown.
// GitHub's "Run workflow" form has a single-line text field, so notes typed or
// pasted there arrive as one long line. Sources, first match wins:
//   1. .github/release-notes/v<version>.md — multi-line notes committed with the release
//   2. the `notes` input — one line, formatted here
// usage: node scripts/release-notes.mjs <version>   (notes input in $NOTES)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SECTIONS = [
  ["Добавлено", /^(добавлен|добавил|новое|новый|новая)/i],
  ["Исправлено", /^(исправлен|исправил|починил|почин)/i],
  ["Улучшено", /^(улучшен|улучшил|ускорен|оптимизирован)/i],
  ["Изменено", /^(изменен|изменён|изменил|переработан|перенесен|перенесён)/i],
  ["Удалено", /^(удален|удалён|удалил|убран)/i],
];
const HEADING = new RegExp(`\\s*\\**(${SECTIONS.map(([name]) => name).join("|")})\\**\\s*:\\s*\\**`, "gi");

function cleanItem(text) {
  return text.replace(/^[\s\-–—•*]+/, "").replace(/\s+/g, " ").trim();
}

/** "Добавлено: - a - b Исправлено: - c" → headed bullet lists. */
function fromMarkers(line) {
  const parts = line.split(HEADING);
  const out = [];
  const intro = cleanItem(parts[0].replace(/\**Изменения для будущего релиза\**/i, ""));
  if (intro) out.push(intro, "");
  for (let i = 1; i < parts.length; i += 2) {
    const name = SECTIONS.find(([n]) => n.toLowerCase() === parts[i].toLowerCase())[0];
    const items = parts[i + 1].split(/\s+[-–•]\s+|^\s*[-–•]\s+/).map(cleanItem).filter(Boolean);
    if (!items.length) continue;
    out.push(`### ${name}`, ...items.map((item) => `- ${item}`), "");
  }
  return out.join("\n").trim();
}

/** "Улучшен A. Добавлена B." → sentences grouped by their first word. */
function fromSentences(line) {
  const sentences = line.split(/(?<=[.!?])\s+(?=[A-ZА-ЯЁ«"])/).map(cleanItem).filter(Boolean);
  const groups = new Map();
  const other = [];
  let last = null;
  for (const sentence of sentences) {
    const section = SECTIONS.find(([, re]) => re.test(sentence));
    if (section) {
      if (!groups.has(section[0])) groups.set(section[0], []);
      last = groups.get(section[0]);
      last.push(sentence);
    } else if (last) {
      last[last.length - 1] += ` ${sentence}`;
    } else {
      other.push(sentence);
    }
  }
  if (!groups.size) return sentences.join("\n\n");
  const out = other.length ? [other.join(" "), ""] : [];
  for (const [name] of SECTIONS) {
    const items = groups.get(name);
    if (items) out.push(`### ${name}`, ...items.map((item) => `- ${item}`), "");
  }
  return out.join("\n").trim();
}

export function formatNotes(raw) {
  const text = String(raw || "").replace(/\\n/g, "\n").replace(/\r\n?/g, "\n").trim();
  if (!text) return "";
  if (text.includes("\n")) return text; // already multi-line Markdown
  HEADING.lastIndex = 0;
  if (HEADING.test(text)) {
    HEADING.lastIndex = 0;
    return fromMarkers(text);
  }
  return fromSentences(text);
}

export function readNotes(version, input, root = process.cwd()) {
  const file = path.join(root, ".github", "release-notes", `v${version}.md`);
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
  return formatNotes(input);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = String(process.argv[2] || "").replace(/^v/, "");
  process.stdout.write(readNotes(version, process.env.NOTES || ""));
}
