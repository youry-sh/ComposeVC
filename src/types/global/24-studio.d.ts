export {};

declare global {
  interface WindowLopsterPart19 {
    studio?: {
      getBootstrap: () => Promise<any>;
      listStyleBooks: () => Promise<any[]>;
      inspectStyleBookFull: (bookId: string) => Promise<any>;
      openStyleBookFolder: (bookId?: string) => Promise<{ ok: boolean; error?: string }>;
      getInstructions: (mode: "video" | "stylebook") => Promise<string>;
      saveInstructions: (mode: "video" | "stylebook", content: string) => Promise<{ ok: boolean; path?: string }>;
      listProjects: () => Promise<any>;
      createProject: (payload: { name?: string; workingDir?: string | null; styleBookId?: string }) => Promise<any>;
      updateProject: (projectId: string, patch: Record<string, unknown>) => Promise<any>;
      setActiveProject: (projectId: string) => Promise<any>;
      deleteProject: (projectId: string) => Promise<any>;
      selectWorkingDir: () => Promise<{ canceled: boolean; path: string | null }>;
      importAssets: (workingDir: string, targetSubdir?: string) => Promise<{ ok: boolean; imported?: string[]; error?: string }>;
      scanAssets: (workingDir: string) => Promise<any[]>;
      renameAsset: (oldPath: string, newName: string) => Promise<{ ok: boolean; newPath?: string; error?: string }>;
      deleteAsset: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
      getTimeline: (projectId: string) => Promise<any>;
      saveTimeline: (projectId: string, timeline: any) => Promise<any>;
      getAnnotations: (projectId: string) => Promise<any[]>;
      saveAnnotations: (projectId: string, annotations: any[]) => Promise<any[]>;
      getVersions: (projectId: string) => Promise<any[]>;
      addVersion: (projectId: string, version: any) => Promise<any>;
      probeMedia: (filePath: string) => Promise<any>;
      ensurePreview: (filePath: string, projectId: string) => Promise<any>;
      extractFrame: (payload: { filePath: string; timeSec: number; projectId: string; outPath?: string }) => Promise<any>;
      extractFilmstrip: (payload: { filePath: string; projectId: string; count?: number }) => Promise<any>;
      extractWaveform: (filePath: string, samplesCount?: number) => Promise<any>;
      processAudio: (payload: { inputPath: string; outputPath: string; operation: string; params?: Record<string, unknown> }) => Promise<any>;
      stripAudio: (inputPath: string, outputPath: string) => Promise<any>;
      renderVideo: (payload: any) => Promise<any>;
      qaAudit: (filePath: string) => Promise<any>;
      detectHardware: (forceRefresh?: boolean) => Promise<any>;
      listTasks: () => Promise<any[]>;
      cancelTask: (taskId: string) => Promise<any>;
      mediaUrl: (filePath: string) => Promise<string>;
      watchWorkingDir: (dirPath: string | null) => Promise<{ ok: boolean; watching?: boolean }>;
      onAssetsChanged: (callback: (payload: { workingDir: string; latestVideoPath?: string; assets?: any[] }) => void) => () => void;
      onTaskUpdate: (callback: (task: any) => void) => () => void;
    };
  }
}
