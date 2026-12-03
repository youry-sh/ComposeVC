const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { ensureStudioDirectories, DEFAULT_BOOK_ID } = require("./styleBookService.cjs");

const DEFAULT_VIDEO_SETTINGS = {
  aspectRatio: "16:9",
  width: 1920,
  height: 1080,
  fps: 30,
  renderer: "cpu",
  container: "mp4",
  codec: "h264",
  qualityCrf: 18,
  bitrateKbps: 18000,
  audioFormat: "aac",
  audioBitrate: "320k",
};

function getRegistryPath(userDataPath) {
  const paths = ensureStudioDirectories(userDataPath);
  return path.join(paths.videoProjects, "projects.json");
}

function readProjectsState(userDataPath) {
  const regPath = getRegistryPath(userDataPath);
  try {
    if (fs.existsSync(regPath)) {
      const parsed = JSON.parse(fs.readFileSync(regPath, "utf8"));
      if (parsed && Array.isArray(parsed.projects)) {
        return parsed;
      }
    }
  } catch {
    /* ignore */
  }
  const initialProject = {
    id: "default-project",
    name: "Untitled Video Project",
    workingDir: null,
    styleBookId: DEFAULT_BOOK_ID,
    status: "draft",
    videoSettings: { ...DEFAULT_VIDEO_SETTINGS },
    activeVideoPath: null,
    compareVideoPath: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const initial = { activeProjectId: initialProject.id, projects: [initialProject] };
  writeProjectsState(userDataPath, initial);
  return initial;
}

function writeProjectsState(userDataPath, state) {
  const regPath = getRegistryPath(userDataPath);
  fs.mkdirSync(path.dirname(regPath), { recursive: true });
  fs.writeFileSync(regPath, JSON.stringify(state, null, 2), "utf8");
}

function getProjectDir(userDataPath, projectId) {
  const paths = ensureStudioDirectories(userDataPath);
  const safeId = String(projectId || "default-project").replace(/[^a-zA-Z0-9_-]/g, "");
  const dir = path.join(paths.videoProjects, safeId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function createProject(userDataPath, { name, workingDir = null, styleBookId = DEFAULT_BOOK_ID }) {
  const state = readProjectsState(userDataPath);
  const id = `proj_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
  const project = {
    id,
    name: String(name || "New Video Project").trim() || "New Video Project",
    workingDir: workingDir || null,
    styleBookId: styleBookId || DEFAULT_BOOK_ID,
    status: "draft",
    videoSettings: { ...DEFAULT_VIDEO_SETTINGS },
    activeVideoPath: null,
    compareVideoPath: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  state.projects.unshift(project);
  state.activeProjectId = id;
  writeProjectsState(userDataPath, state);
  getProjectDir(userDataPath, id);
  return project;
}

function updateProject(userDataPath, projectId, patch) {
  const state = readProjectsState(userDataPath);
  const idx = state.projects.findIndex((p) => p.id === projectId);
  if (idx === -1) throw new Error(`Project ${projectId} not found`);
  const prev = state.projects[idx];
  const next = {
    ...prev,
    ...patch,
    videoSettings: patch.videoSettings
      ? { ...prev.videoSettings, ...patch.videoSettings }
      : prev.videoSettings,
    updatedAt: Date.now(),
  };
  state.projects[idx] = next;
  writeProjectsState(userDataPath, state);
  return next;
}

function setActiveProject(userDataPath, projectId) {
  const state = readProjectsState(userDataPath);
  if (!state.projects.some((p) => p.id === projectId)) {
    throw new Error(`Project ${projectId} not found`);
  }
  state.activeProjectId = projectId;
  writeProjectsState(userDataPath, state);
  return state;
}

function deleteProject(userDataPath, projectId) {
  const state = readProjectsState(userDataPath);
  const filtered = state.projects.filter((p) => p.id !== projectId);
  const paths = ensureStudioDirectories(userDataPath);
  const safeId = String(projectId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (safeId) {
    const dir = path.join(paths.videoProjects, safeId);
    try {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  if (filtered.length === 0) {
    const fallback = {
      id: `proj_${Date.now()}`,
      name: "Untitled Video Project",
      workingDir: null,
      styleBookId: DEFAULT_BOOK_ID,
      status: "draft",
      videoSettings: { ...DEFAULT_VIDEO_SETTINGS },
      activeVideoPath: null,
      compareVideoPath: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const nextState = { activeProjectId: fallback.id, projects: [fallback] };
    writeProjectsState(userDataPath, nextState);
    return nextState;
  }
  const nextActive =
    state.activeProjectId === projectId || !filtered.some((p) => p.id === state.activeProjectId)
      ? filtered[0].id
      : state.activeProjectId;
  const nextState = { activeProjectId: nextActive, projects: filtered };
  writeProjectsState(userDataPath, nextState);
  return nextState;
}

function readProjectJson(userDataPath, projectId, fileName, fallback) {
  const dir = getProjectDir(userDataPath, projectId);
  const file = path.join(dir, fileName);
  try {
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

function writeProjectJson(userDataPath, projectId, fileName, data) {
  const dir = getProjectDir(userDataPath, projectId);
  const file = path.join(dir, fileName);
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
  return data;
}

function getTimeline(userDataPath, projectId) {
  return readProjectJson(userDataPath, projectId, "timeline.json", {
    duration: 15,
    zoom: 1,
    markers: [],
    tracks: [
      { id: "v1", name: "Video 1", type: "video", muted: false, solo: false, clips: [] },
      { id: "a1", name: "Music", type: "audio", muted: false, solo: false, volume: 0.7, clips: [] },
      { id: "a2", name: "SFX / Voice", type: "audio", muted: false, solo: false, volume: 1.0, clips: [] },
    ],
  });
}

function saveTimeline(userDataPath, projectId, timeline) {
  return writeProjectJson(userDataPath, projectId, "timeline.json", timeline);
}

function getAnnotations(userDataPath, projectId) {
  return readProjectJson(userDataPath, projectId, "annotations.json", []);
}

function saveAnnotations(userDataPath, projectId, annotations) {
  return writeProjectJson(userDataPath, projectId, "annotations.json", annotations);
}

function getVersions(userDataPath, projectId) {
  return readProjectJson(userDataPath, projectId, "versions.json", []);
}

function addVersion(userDataPath, projectId, versionEntry) {
  const versions = getVersions(userDataPath, projectId);
  const entry = {
    id: `ver_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
    label: versionEntry.label || `v${versions.length + 1}`,
    videoPath: versionEntry.videoPath,
    note: versionEntry.note || "",
    qa: versionEntry.qa || null,
    createdAt: Date.now(),
  };
  versions.unshift(entry);
  writeProjectJson(userDataPath, projectId, "versions.json", versions);
  return entry;
}

function categorizeAsset(relPath) {
  const lower = relPath.toLowerCase();
  const ext = path.extname(lower);
  if ([".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".mpeg", ".ts"].includes(ext)) {
    if (lower.includes("render") || lower.includes("export") || lower.includes("output") || lower.includes("final")) {
      return "rendered";
    }
    if (lower.includes("preview") || lower.includes("temp") || lower.includes("intermediate")) {
      return "intermediate";
    }
    return "video";
  }
  if ([".mp3", ".wav", ".aac", ".ogg", ".flac", ".m4a"].includes(ext)) {
    if (lower.includes("sfx") || lower.includes("sound") || lower.includes("whoosh") || lower.includes("click")) {
      return "sfx";
    }
    return "music";
  }
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"].includes(ext)) {
    return "image";
  }
  return "other";
}

function scanProjectAssets(workingDir) {
  if (!workingDir || !fs.existsSync(workingDir)) return [];
  const assets = [];
  const ignoreDirs = new Set(["node_modules", ".git", ".venv", "__pycache__", "dist"]);

  function walk(dir, depth) {
    if (depth > 4 || assets.length >= 400) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!ignoreDirs.has(entry.name)) walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        const relPath = path.relative(workingDir, fullPath);
        const category = categorizeAsset(relPath);
        if (category === "other") continue;
        try {
          const stat = fs.statSync(fullPath);
          assets.push({
            id: crypto.createHash("sha1").update(fullPath).digest("hex").slice(0, 10),
            name: entry.name,
            relativePath: relPath,
            path: fullPath,
            category,
            size: stat.size,
            updatedAt: stat.mtimeMs,
          });
        } catch {
          /* ignore */
        }
      }
    }
  }

  walk(workingDir, 0);
  assets.sort((a, b) => b.updatedAt - a.updatedAt);
  return assets;
}

module.exports = {
  DEFAULT_VIDEO_SETTINGS,
  readProjectsState,
  createProject,
  updateProject,
  setActiveProject,
  deleteProject,
  getProjectDir,
  getTimeline,
  saveTimeline,
  getAnnotations,
  saveAnnotations,
  getVersions,
  addVersion,
  scanProjectAssets,
};
