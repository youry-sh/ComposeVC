const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { countTokens } = require("../agent/tokenCount.cjs");

const DEFAULT_BOOK_ID = "motion-design";

function getStudioRoot(userDataPath) {
  return path.join(userDataPath, "Studio");
}

function getStudioPaths(userDataPath) {
  const root = getStudioRoot(userDataPath);
  return {
    root,
    videoProjects: path.join(root, "VideoProjects"),
    styleBooks: path.join(root, "StyleBooks"),
    sessionsVideo: path.join(root, "Sessions", "video"),
    sessionsStyleBook: path.join(root, "Sessions", "stylebook"),
    instructions: path.join(root, "Instructions"),
    cache: path.join(root, "Cache"),
    assets: path.join(root, "Assets"),
    tasks: path.join(root, "Tasks"),
  };
}

function ensureStudioDirectories(userDataPath) {
  const paths = getStudioPaths(userDataPath);
  for (const dir of Object.values(paths)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return paths;
}

function resolveBundledStyleBooksDir(appRootPath) {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "studio", "stylebooks") : null,
    appRootPath ? path.join(appRootPath, "studio", "stylebooks") : null,
    appRootPath ? path.join(appRootPath, "resources", "studio", "stylebooks") : null,
    path.resolve(__dirname, "..", "..", "resources", "studio", "stylebooks"),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        return dir;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

function copyDirNonDestructive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirNonDestructive(srcPath, destPath);
    } else if (entry.isFile()) {
      // Never overwrite user-modified or existing stylebook files on startup
      if (!fs.existsSync(destPath)) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }
}

function bootstrapBundledStyleBooks(userDataPath, appRootPath) {
  const paths = ensureStudioDirectories(userDataPath);
  const bundledRoot = resolveBundledStyleBooksDir(appRootPath);
  if (!bundledRoot) return { bootstrapped: false, reason: "Bundled stylebooks directory not found" };

  try {
    const entries = fs.readdirSync(bundledRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const srcBook = path.join(bundledRoot, entry.name);
      const destBook = path.join(paths.styleBooks, entry.name);
      if (!fs.existsSync(destBook)) {
        copyDirNonDestructive(srcBook, destBook);
      } else {
        // Fill in missing files only if this is an empty directory
        const existingFiles = collectMarkdownFiles(destBook);
        if (existingFiles.length === 0) {
          copyDirNonDestructive(srcBook, destBook);
        }
      }
    }
    return { bootstrapped: true };
  } catch (err) {
    return { bootstrapped: false, reason: err?.message || String(err) };
  }
}

function collectMarkdownFiles(bookDir) {
  const results = [];
  if (!fs.existsSync(bookDir)) return results;

  function walk(currentDir, relPrefix) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile() && /\.(md|markdown|mdx)$/i.test(entry.name)) {
        results.push({ fullPath, relativePath: relPath });
      }
    }
  }

  walk(bookDir, "");

  // Keep INDEX file first, then natural numeric/lexicographic order
  results.sort((a, b) => {
    const aIsIdx = /^(00-)?index\.(md|markdown|mdx)$/i.test(path.basename(a.relativePath));
    const bIsIdx = /^(00-)?index\.(md|markdown|mdx)$/i.test(path.basename(b.relativePath));
    if (aIsIdx && !bIsIdx) return -1;
    if (!aIsIdx && bIsIdx) return 1;
    return a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: "base" });
  });

  return results;
}

function humanizeBookName(bookId) {
  if (bookId === "motion-design") return "Motion Design Encyclopedia";
  return String(bookId || "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function inspectStyleBook(bookDir, bookId) {
  const mdFiles = collectMarkdownFiles(bookDir);
  const hash = crypto.createHash("sha1");
  let totalChars = 0;
  let maxMtime = 0;
  let hasIndex = false;
  const seen = new Set();

  for (const item of mdFiles) {
    if (seen.has(item.relativePath)) continue;
    seen.add(item.relativePath);
    const stat = fs.statSync(item.fullPath);
    totalChars += stat.size;
    if (stat.mtimeMs > maxMtime) maxMtime = stat.mtimeMs;
    if (/^(00-)?index\.(md|markdown|mdx)$/i.test(path.basename(item.relativePath))) {
      hasIndex = true;
    }
    hash.update(`${item.relativePath}:${stat.size}:${Math.floor(stat.mtimeMs)}|`);
  }

  // Approximate tokens rapidly for list view; exact count computed on full load
  const estimatedTokens = Math.ceil(totalChars / 3.4);
  return {
    id: bookId,
    name: humanizeBookName(bookId),
    path: bookDir,
    fileCount: seen.size,
    totalChars,
    estimatedTokens,
    versionHash: hash.digest("hex").slice(0, 12),
    updatedAt: maxMtime || Date.now(),
    hasIndex,
  };
}

function listStyleBooks(userDataPath) {
  const paths = ensureStudioDirectories(userDataPath);
  const entries = fs.readdirSync(paths.styleBooks, { withFileTypes: true });
  const books = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const bookDir = path.join(paths.styleBooks, entry.name);
    books.push(inspectStyleBook(bookDir, entry.name));
  }
  books.sort((a, b) => {
    if (a.id === DEFAULT_BOOK_ID && b.id !== DEFAULT_BOOK_ID) return -1;
    if (b.id === DEFAULT_BOOK_ID && a.id !== DEFAULT_BOOK_ID) return 1;
    return a.name.localeCompare(b.name);
  });
  return books;
}

/**
 * Loads EVERY single Markdown file inside the selected style book directory
 * recursively without truncation, without count limits, and without silent omission.
 */
function loadFullStyleBook(userDataPath, bookId) {
  const paths = ensureStudioDirectories(userDataPath);
  const safeId = String(bookId || "").replace(/[\\/]+/g, "").trim();
  if (!safeId) throw new Error("Style book ID is empty");

  const bookDir = path.join(paths.styleBooks, safeId);
  if (!fs.existsSync(bookDir) || !fs.statSync(bookDir).isDirectory()) {
    throw new Error(`Style book "${safeId}" not found in ${paths.styleBooks}`);
  }

  const mdFiles = collectMarkdownFiles(bookDir);
  if (mdFiles.length === 0) {
    throw new Error(`Style book "${safeId}" contains no Markdown files`);
  }

  const hash = crypto.createHash("sha1");
  const seen = new Set();
  const files = [];
  let totalChars = 0;
  let totalTokens = 0;

  for (const item of mdFiles) {
    if (seen.has(item.relativePath)) continue;
    seen.add(item.relativePath);
    const content = fs.readFileSync(item.fullPath, "utf8");
    const stat = fs.statSync(item.fullPath);
    const chars = content.length;
    const tokens = countTokens(content);
    totalChars += chars;
    totalTokens += tokens;
    hash.update(`${item.relativePath}:${chars}:${Math.floor(stat.mtimeMs)}|`);
    files.push({
      relativePath: item.relativePath,
      chars,
      tokens,
      content,
    });
  }

  const versionHash = hash.digest("hex").slice(0, 12);
  const header = [
    `# STYLE BOOK: ${humanizeBookName(safeId)} (${safeId})`,
    `Total Documents Loaded: ${files.length}`,
    `Total Characters: ${totalChars}`,
    `Version Hash: ${versionHash}`,
    `Integrity: FULL_COMPLETE_LOAD (0 truncated, 0 skipped)`,
    "",
  ].join("\n");

  const body = files
    .map((f, idx) => `\n=== DOCUMENT ${idx + 1}/${files.length}: ${f.relativePath} ===\n\n${f.content.trimEnd()}`)
    .join("\n\n");

  return {
    id: safeId,
    name: humanizeBookName(safeId),
    path: bookDir,
    fileCount: files.length,
    totalChars,
    totalTokens,
    versionHash,
    files,
    compiledText: `${header}${body}`,
  };
}

function readModeInstructions(userDataPath, mode) {
  const paths = ensureStudioDirectories(userDataPath);
  const file = path.join(paths.instructions, mode === "stylebook" ? "stylebook.md" : "video.md");
  try {
    if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
  } catch {
    /* ignore */
  }
  return "";
}

function writeModeInstructions(userDataPath, mode, content) {
  const paths = ensureStudioDirectories(userDataPath);
  const file = path.join(paths.instructions, mode === "stylebook" ? "stylebook.md" : "video.md");
  fs.writeFileSync(file, String(content || ""), "utf8");
  return { ok: true, path: file };
}


/** Bundled Motion Kit (resources/studio/kit) — engine, director, renderer, frame study. */
function resolveStudioKitDir(appRootPath) {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "studio", "kit") : null,
    appRootPath ? path.join(appRootPath, "resources", "studio", "kit") : null,
    path.resolve(__dirname, "..", "..", "resources", "studio", "kit"),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, "render.mjs"))) return dir;
    } catch {
      /* ignore */
    }
  }
  return null;
}

/**
 * Compact style book for models whose context cannot hold the full book:
 * core chapters (index, philosophy, editing & storytelling, anti-slop) in full,
 * every other chapter listed with its absolute path so the agent can read it on demand.
 */
function compactStyleBook(book, maxTokens = 24000) {
  if (!book) return "";
  const core = /(^|\/)(00|01|02|03|04|31|32|33|34|35|36|52|53|54|55|56|57|58|59)-/;
  const included = [];
  let used = 0;
  for (const f of book.files || []) {
    if (!core.test(f.relativePath)) continue;
    if (used + f.tokens > maxTokens) continue;
    included.push(f);
    used += f.tokens;
  }
  const inc = new Set(included.map((f) => f.relativePath));
  const index = (book.files || [])
    .filter((f) => !inc.has(f.relativePath))
    .map((f) => `- ${path.join(book.path, f.relativePath)}`)
    .join("\n");
  return [
    `# STYLE BOOK (COMPACT): ${book.name} — ${included.length}/${book.fileCount} core chapters loaded, the rest on demand`,
    ...included.map((f) => `\n=== ${f.relativePath} ===\n\n${f.content.trimEnd()}`),
    `\n=== OTHER CHAPTERS — open with read_file only when you need that topic ===\n${index}`,
  ].join("\n");
}

function getDefaultStudioSystemPrompt(mode) {
  if (mode === "stylebook") {
    return [
      "You are ComposeVC Style Book Studio — an elite visual design researcher, art director, and technical documentation architect.",
      "Your workspace is strictly isolated inside UserData/Studio/StyleBooks.",
      "",
      "MISSION:",
      "Create comprehensive, publication-grade Visual Language & Video Production Encyclopedias (typically 50-60+ interconnected Markdown chapters, unless the user explicitly specifies a smaller scope). These are NOT brief notes or generic advice lists — they are complete operating manuals for AI agents and human directors.",
      "",
      "MANDATORY WORKFLOW:",
      "1. RESEARCH PHASE (if video/visual materials or URLs are provided):",
      "   - Download materials into a temporary directory OUTSIDE UserData/Studio/StyleBooks (e.g. /tmp/stylebook_research).",
      "   - Inspect every material rigorously using ffprobe, ffmpeg, and Python/OpenCV: resolution, FPS, scene cuts & average shot length (ASL), motion energy & optical flow, color luminance/saturation/palettes, edge density & spatial focus, typography timing, and audio-visual transient synchronization.",
      "   - Extract frames and analyze sequences thoroughly using ffmpeg + read_image (read-image) so you visually inspect real frames. If any source is unavailable, never fabricate observations.",
      "   - Synthesize findings into universal, adaptable professional principles — NEVER lock every future project into a single fixed palette, font, or effect.",
      "   - Delete temporary research files after analysis. NEVER place raw videos, frames, or source links inside the final StyleBook folder, and NEVER mention source platforms, URLs, or 'in the first video' in the final Markdown chapters.",
      "",
      "2. BOOK ARCHITECTURE (50-60+ interconnected Markdown chapters):",
      "   - Create a dedicated kebab-case directory inside UserData/Studio/StyleBooks/<book-id>/ (never overwrite existing style books unless explicitly instructed).",
      "   - Organize into clear domains: 00. Core System (00-INDEX.md, philosophy, visual direction, decision making, creative thinking), 01. Visual Design (composition, framing, hierarchy, negative space, depth, color, lighting, textures, graphic elements, consistency), 02. Typography (foundations, font selection, hierarchy, kinetic type, text animation, legibility), 03. Motion Design (foundations, animation principles, easing curves, object rigging, camera, parallax, masking, morphing, continuity, timing), 04. Editing & Storytelling (foundations, transitions, rhythm, storytelling, retention, opening/ending, emotional progression), 05. Sound Design (foundations, music/BPM, SFX layering, AV sync, spatial audio, mixing LUFS/dBTP), 06. Video Production (pipeline, art direction, storyboard, UI/screen capture, compositing, rendering/codecs, optimization, QA), 07. Anti-AI-Slop System (8 dedicated chapters banning fake HUDs, useless labels like SYSTEM ONLINE/LOADING, generic glitch/particles, bad typography, audio spam, visual overdesign, empty hype), 08. AI Agent Skill (master operational protocol with selective-reading matrix).",
      "",
      "3. CHAPTER QUALITY STANDARD:",
      "   - Every chapter must be deep, actionable, and technically exact (exact ms ranges, Bezier curves, LUFS/dBTP targets, safe zones, contrast ratios, reading speed formulas, bad vs good examples, self-checklists, and relative cross-links).",
      "   - After writing all chapters, run an automated audit script verifying file count, relative markdown links, absence of forbidden source mentions, and absence of empty/stub chapters.",
    ].join("\n");
  }

  const kit = resolveStudioKitDir() || "(motion kit not found — build scenes manually)";
  return [
    "You are ComposeVC Video Studio — film director, editor and motion designer in one. You deliver a FINISHED, cinematic video fast: plan once, build once, check, render. Do not ask questions unless an essential file is missing — choose strong defaults yourself.",
    "",
    `YOUR SUPERPOWER — THE MOTION KIT: ${kit}`,
    `Read ${kit}/KIT.md once at the start (it is short). The kit turns a plan.json (WHAT to say) into a cinematic film (HOW): reading-time pacing, energy curve, beat-snapped cuts, transitions, camera moves, kinetic typography, grain, vignette, whooshes/hits and -14 LUFS loudness are automatic. Use it for every video. Write custom code (Remotion/Canvas/FFmpeg/Python) ONLY for an effect the kit cannot express — and still use the kit's render/study scripts for QA.`,
    "",
    "PROTOCOL — always in this order, commands back-to-back, no long commentary between steps:",
    "1. BRIEF → PLAN. Read the user's ENTIRE message however long (books, scripts, 20k+ characters). Write studio/plan.md (logline, audience, tone, theme, energy, target duration, acts, shot list), then studio/plan.json exactly per KIT.md. Long sources: compress into acts → chapters → scenes, keep the strongest lines verbatim, never drop the ending. Shortcut: save the text to studio/script.txt, run `node \"KIT/direct.mjs\" --from-text studio/script.txt --theme <theme> --aspect <aspect>`, then improve the generated plan by hand.",
    "2. MEDIA. Use real project images (listed in PROJECT CONTEXT) in image / split / grid scenes. Never invent paths. If there is an audio file, set it as plan.music.",
    `3. DIRECT. node "${kit}/direct.mjs" studio/plan.json — read the printed shot table; fix pacing in the PLAN, not in code.`,
    `4. PREVIEW. node "${kit}/render.mjs" studio/timeline.json --preview — open studio/preview/contact.png with read_image. Fix any clipped, overlapping, low-contrast or empty frame. At most 2 preview rounds.`,
    `5. RENDER. node "${kit}/render.mjs" studio/timeline.json --out renders/final_<slug>.mp4 — map VIDEO SETTINGS: aspect → plan.format.aspect, FPS → plan.format.fps, GPU encoder → --encoder h264_nvenc (etc.), CRF → --crf. Renders take minutes: use a long timeout / async run. The Studio player opens new renders automatically.`,
    `6. QA. node "${kit}/study.mjs" renders/<file>.mp4 — confirm resolution, fps, duration, audio stream; look at its contact.png. Then report in 3–6 lines: what the video is, its length and the file path.`,
    "",
    "CRAFT (what makes it look expensive): hook in the first 2 seconds (bold claim or striking number — never a logo or 'Welcome'); ONE idea per scene; statements ≤ 18 words; exactly one emphasis word per text scene; alternate scene types (text → image → number → list), never 3 identical in a row; a chapter card every 4–6 scenes in videos over 40 s; outro answers the hook; write in the user's language.",
    "STYLE BOOK = taste reference. When a decision is unclear (palette, type, transitions, rhythm, sound), open only the matching chapter file listed in the STYLE BOOK section with read_file. To learn from a reference video the user gives, run study.mjs on it and match its average shot length and cut rhythm (plan.bpm / energy / targetDuration).",
    "ZERO AI-SLOP: no fake HUDs, status labels (SYSTEM ONLINE, LOADING), random codes, unmotivated glitch or particles. Every element must serve the story.",
    "DEV MODE FEEDBACK: when frame annotations are attached, change only the affected scenes in plan.json, re-run direct + `render --from <s> --to <e>` to check that range, then the full render.",
    "RESPECT VIDEO SETTINGS exactly (aspect, resolution, fps, encoder, container).",
  ].join("\n");
}

module.exports = {
  DEFAULT_BOOK_ID,
  getStudioRoot,
  getStudioPaths,
  ensureStudioDirectories,
  bootstrapBundledStyleBooks,
  listStyleBooks,
  loadFullStyleBook,
  readModeInstructions,
  writeModeInstructions,
  getDefaultStudioSystemPrompt,
  resolveStudioKitDir,
  compactStyleBook,
};
