const fs = require("node:fs");
const path = require("node:path");
const { dialog, shell, BrowserWindow } = require("electron");
const styleBookService = require("./styleBookService.cjs");
const projectService = require("./studioProjectService.cjs");
const ffmpegService = require("./ffmpegService.cjs");
const { studioMediaUrlFromPath } = require("./studioMediaProtocol.cjs");

function broadcastTaskUpdate(task) {
  if (!task) return;
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) {
        win.webContents.send("studio:task-update", task);
      }
    } catch {
      /* ignore */
    }
  }
}

function registerStudioIpc(ipcMain, app, appRootPath) {
  const getUserData = () => app.getPath("userData");

  // Bootstrap bundled style books into UserData on startup (non-destructive)
  try {
    styleBookService.bootstrapBundledStyleBooks(getUserData(), appRootPath);
  } catch (err) {
    console.warn("[studio] bootstrapBundledStyleBooks failed:", err?.message || err);
  }

  // Fast path for opening Studio: no ffmpeg probing here (encoder tests take
  // seconds) — the renderer asks `studio:detect-hardware` separately.
  ipcMain.handle("studio:get-bootstrap", async () => {
    const userData = getUserData();
    styleBookService.bootstrapBundledStyleBooks(userData, appRootPath);
    const paths = styleBookService.getStudioPaths(userData);
    const styleBooks = styleBookService.listStyleBooks(userData);
    const projectsState = projectService.readProjectsState(userData);
    return {
      ok: true,
      paths: {
        sessionsVideo: paths.sessionsVideo,
        sessionsStyleBook: paths.sessionsStyleBook,
        styleBooks: paths.styleBooks,
        videoProjects: paths.videoProjects,
      },
      styleBooks,
      projectsState,
      instructions: {
        video: styleBookService.readModeInstructions(userData, "video"),
        stylebook: styleBookService.readModeInstructions(userData, "stylebook"),
      },
      tasks: ffmpegService.listTasks(),
    };
  });

  ipcMain.handle("studio:list-stylebooks", async () => {
    return styleBookService.listStyleBooks(getUserData());
  });

  ipcMain.handle("studio:inspect-stylebook-full", async (_event, bookId) => {
    try {
      const full = styleBookService.loadFullStyleBook(getUserData(), bookId);
      return {
        ok: true,
        id: full.id,
        name: full.name,
        path: full.path,
        fileCount: full.fileCount,
        totalChars: full.totalChars,
        totalTokens: full.totalTokens,
        versionHash: full.versionHash,
        files: full.files.map((f) => ({ relativePath: f.relativePath, chars: f.chars, tokens: f.tokens })),
      };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:open-stylebook-folder", async (_event, bookId) => {
    const paths = styleBookService.getStudioPaths(getUserData());
    const target = bookId ? path.join(paths.styleBooks, String(bookId).replace(/[\\/]+/g, "")) : paths.styleBooks;
    if (fs.existsSync(target)) {
      await shell.openPath(target);
      return { ok: true };
    }
    return { ok: false, error: "Directory not found" };
  });

  ipcMain.handle("studio:get-instructions", async (_event, mode) => {
    return styleBookService.readModeInstructions(getUserData(), mode);
  });

  ipcMain.handle("studio:save-instructions", async (_event, { mode, content }) => {
    return styleBookService.writeModeInstructions(getUserData(), mode, content);
  });

  ipcMain.handle("studio:list-projects", async () => {
    return projectService.readProjectsState(getUserData());
  });

  ipcMain.handle("studio:create-project", async (_event, payload) => {
    return projectService.createProject(getUserData(), payload || {});
  });

  ipcMain.handle("studio:update-project", async (_event, { projectId, patch }) => {
    return projectService.updateProject(getUserData(), projectId, patch || {});
  });

  ipcMain.handle("studio:set-active-project", async (_event, projectId) => {
    return projectService.setActiveProject(getUserData(), projectId);
  });

  ipcMain.handle("studio:delete-project", async (_event, projectId) => {
    return projectService.deleteProject(getUserData(), projectId);
  });

  ipcMain.handle("studio:select-working-dir", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, {
      title: "Выберите рабочую директорию проекта Video Studio",
      properties: ["openDirectory", "createDirectory"],
    });
    if (res.canceled || !res.filePaths?.length) return { canceled: true, path: null };
    return { canceled: false, path: res.filePaths[0] };
  });

  ipcMain.handle("studio:import-assets", async (event, { workingDir, targetSubdir = "assets" }) => {
    if (!workingDir || !fs.existsSync(workingDir)) {
      return { ok: false, error: "Рабочая директория не выбрана" };
    }
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, {
      title: "Импорт материалов в проект",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Media Files", extensions: ["mp4", "mov", "mkv", "webm", "avi", "m4v", "mpeg", "ts", "mp3", "wav", "aac", "ogg", "flac", "m4a", "png", "jpg", "jpeg", "webp", "svg"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths?.length) return { ok: true, imported: [] };
    const destDir = path.join(workingDir, targetSubdir);
    fs.mkdirSync(destDir, { recursive: true });
    const imported = [];
    for (const src of res.filePaths) {
      const base = path.basename(src);
      let dest = path.join(destDir, base);
      if (fs.existsSync(dest) && path.resolve(src) !== path.resolve(dest)) {
        const ext = path.extname(base);
        const stem = path.basename(base, ext);
        dest = path.join(destDir, `${stem}_${Date.now()}${ext}`);
      }
      if (path.resolve(src) !== path.resolve(dest)) {
        fs.copyFileSync(src, dest);
      }
      imported.push(dest);
    }
    return { ok: true, imported };
  });

  ipcMain.handle("studio:scan-assets", async (_event, workingDir) => {
    const items = projectService.scanProjectAssets(workingDir);
    return items.map((item) => ({ ...item, mediaUrl: studioMediaUrlFromPath(item.path) }));
  });

  ipcMain.handle("studio:rename-asset", async (_event, { oldPath, newName }) => {
    if (!oldPath || !fs.existsSync(oldPath)) return { ok: false, error: "File not found" };
    const cleanName = path.basename(String(newName || "").trim());
    if (!cleanName) return { ok: false, error: "Invalid name" };
    const newPath = path.join(path.dirname(oldPath), cleanName);
    if (fs.existsSync(newPath)) return { ok: false, error: "Target already exists" };
    fs.renameSync(oldPath, newPath);
    return { ok: true, newPath };
  });

  ipcMain.handle("studio:delete-asset", async (_event, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: "File not found" };
    fs.unlinkSync(filePath);
    return { ok: true };
  });

  ipcMain.handle("studio:get-timeline", async (_event, projectId) => {
    return projectService.getTimeline(getUserData(), projectId);
  });

  ipcMain.handle("studio:save-timeline", async (_event, { projectId, timeline }) => {
    return projectService.saveTimeline(getUserData(), projectId, timeline);
  });

  ipcMain.handle("studio:get-annotations", async (_event, projectId) => {
    return projectService.getAnnotations(getUserData(), projectId);
  });

  ipcMain.handle("studio:save-annotations", async (_event, { projectId, annotations }) => {
    return projectService.saveAnnotations(getUserData(), projectId, annotations);
  });

  ipcMain.handle("studio:get-versions", async (_event, projectId) => {
    return projectService.getVersions(getUserData(), projectId);
  });

  ipcMain.handle("studio:add-version", async (_event, { projectId, version }) => {
    return projectService.addVersion(getUserData(), projectId, version);
  });

  ipcMain.handle("studio:probe-media", async (_event, filePath) => {
    try {
      const probe = await ffmpegService.probeMedia(filePath);
      return { ok: true, probe, mediaUrl: studioMediaUrlFromPath(filePath) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:ensure-preview", async (_event, { filePath, projectId }) => {
    try {
      const projDir = projectService.getProjectDir(getUserData(), projectId);
      const cacheDir = path.join(projDir, "preview-cache");
      const res = await ffmpegService.ensurePreview(filePath, cacheDir, broadcastTaskUpdate);
      return {
        ok: true,
        ...res,
        mediaUrl: studioMediaUrlFromPath(res.previewPath),
      };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:extract-frame", async (_event, { filePath, timeSec, projectId, outPath }) => {
    try {
      const projDir = projectService.getProjectDir(getUserData(), projectId);
      const target = outPath || path.join(projDir, "preview-cache", `frame_${Date.now()}.png`);
      const saved = await ffmpegService.extractFrame(filePath, timeSec, target);
      return { ok: true, path: saved, mediaUrl: studioMediaUrlFromPath(saved) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:extract-filmstrip", async (_event, { filePath, projectId, count = 20 }) => {
    try {
      const projDir = projectService.getProjectDir(getUserData(), projectId);
      const cacheDir = path.join(projDir, "preview-cache");
      const frames = await ffmpegService.extractFilmstrip(filePath, cacheDir, count);
      return {
        ok: true,
        frames: frames.map((f) => ({ ...f, mediaUrl: studioMediaUrlFromPath(f.path) })),
      };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:extract-waveform", async (_event, { filePath, samplesCount = 240 }) => {
    try {
      const wf = await ffmpegService.extractAudioWaveform(filePath, samplesCount);
      return { ok: true, ...wf };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:process-audio", async (_event, payload) => {
    try {
      const res = await ffmpegService.processAudioFile(payload);
      return { ok: true, ...res, mediaUrl: studioMediaUrlFromPath(res.outputPath) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:strip-audio", async (_event, { inputPath, outputPath }) => {
    try {
      const res = await ffmpegService.stripAudioFromVideo(inputPath, outputPath);
      return { ok: true, ...res, mediaUrl: studioMediaUrlFromPath(res.outputPath) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:render-video", async (_event, { projectId, inputVideoPath, outputPath, videoSettings, audioMixClips }) => {
    try {
      const res = await ffmpegService.renderProjectVideo({
        inputVideoPath,
        outputPath,
        videoSettings,
        audioMixClips,
        onUpdate: broadcastTaskUpdate,
      });
      const qa = await ffmpegService.qaAuditVideo(res.outputPath).catch(() => null);
      const version = projectService.addVersion(getUserData(), projectId, {
        label: `Render ${new Date().toLocaleTimeString()}`,
        videoPath: res.outputPath,
        note: `${videoSettings.width}x${videoSettings.height} @ ${videoSettings.fps}fps (${res.encoderUsed})`,
        qa,
      });
      return { ok: true, ...res, qa, version, mediaUrl: studioMediaUrlFromPath(res.outputPath) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:qa-audit", async (_event, filePath) => {
    try {
      const qa = await ffmpegService.qaAuditVideo(filePath);
      return { ok: true, qa };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle("studio:detect-hardware", async (_event, forceRefresh = false) => {
    return ffmpegService.detectHardwareCapabilities(Boolean(forceRefresh));
  });

  ipcMain.handle("studio:list-tasks", async () => {
    return ffmpegService.listTasks();
  });

  ipcMain.handle("studio:cancel-task", async (_event, taskId) => {
    return ffmpegService.cancelTask(taskId);
  });

  ipcMain.handle("studio:media-url", async (_event, filePath) => {
    return studioMediaUrlFromPath(filePath);
  });

  let currentWatcher = null;
  let watchTimer = null;
  let knownVideoMeta = new Map(); // path -> { mtime, size }
  let pendingSizes = new Map(); // path -> size (to ensure file finished writing)

  const stopWatcher = () => {
    if (watchTimer) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
    if (currentWatcher) {
      try {
        currentWatcher.close();
      } catch {
        /* ignore */
      }
      currentWatcher = null;
    }
  };

  const checkDirForNewVideos = async (dirPath) => {
    if (!dirPath || !fs.existsSync(dirPath)) return;
    const assets = projectService.scanProjectAssets(dirPath);
    let newestVideo = null;
    for (const a of assets) {
      if (!["video", "rendered", "intermediate"].includes(a.category)) continue;
      if (a.path.includes("preview-cache")) continue;
      if (a.size < 2048) continue;

      const prev = knownVideoMeta.get(a.path);
      if (!prev || a.updatedAt > prev.mtime || a.size !== prev.size) {
        // Wait until file size stabilizes between two checks (not actively written by ffmpeg)
        const lastSeenSize = pendingSizes.get(a.path);
        if (lastSeenSize !== a.size) {
          pendingSizes.set(a.path, a.size);
          continue;
        }
        // Verify file is readable & valid via ffprobe before notifying player
        const probeOk = await ffmpegService.probeMedia(a.path).then((p) => Boolean(p?.hasVideo && p.duration > 0)).catch(() => false);
        if (!probeOk) continue;

        pendingSizes.delete(a.path);
        knownVideoMeta.set(a.path, { mtime: a.updatedAt, size: a.size });
        if (!newestVideo || a.updatedAt > newestVideo.updatedAt) {
          newestVideo = a;
        }
      }
    }
    if (newestVideo) {
      for (const win of BrowserWindow.getAllWindows()) {
        try {
          if (!win.isDestroyed()) {
            win.webContents.send("studio:assets-changed", {
              workingDir: dirPath,
              latestVideoPath: newestVideo.path,
              assets: assets.map((item) => ({ ...item, mediaUrl: studioMediaUrlFromPath(item.path) })),
            });
          }
        } catch {
          /* ignore */
        }
      }
    }
  };

  ipcMain.handle("studio:watch-working-dir", async (_event, dirPath) => {
    stopWatcher();
    knownVideoMeta = new Map();
    pendingSizes = new Map();
    if (!dirPath || !fs.existsSync(dirPath)) return { ok: true, watching: false };
    // Seed existing video mtimes so we only auto-open newly created/updated files
    const initialAssets = projectService.scanProjectAssets(dirPath);
    for (const a of initialAssets) {
      if (["video", "rendered", "intermediate"].includes(a.category)) {
        knownVideoMeta.set(a.path, { mtime: a.updatedAt, size: a.size });
      }
    }
    try {
      currentWatcher = fs.watch(dirPath, { recursive: true }, () => {
        setTimeout(() => void checkDirForNewVideos(dirPath), 900);
      });
    } catch {
      /* fallback to polling below */
    }
    watchTimer = setInterval(() => void checkDirForNewVideos(dirPath), 1500);
    return { ok: true, watching: true };
  });
}

module.exports = { registerStudioIpc };
