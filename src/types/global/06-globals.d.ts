export {};

declare global {
interface WindowLopsterPart01 {
updateStatus: () => Promise<ComposeVCUpdateStatus>;

updateCheck: () => Promise<ComposeVCUpdateStatus>;

updateDownload: (options?: { install?: boolean }) => Promise<ComposeVCUpdateStatus>;

updateInstall: () => Promise<{ ok: boolean; error?: string }>;

updateSetConfig: (patch: { channel?: "latest" | "beta"; autoCheck?: boolean }) => Promise<ComposeVCUpdateStatus>;

updateOpenRelease: () => Promise<{ ok: boolean; url?: string }>;

onUpdateStatus: (callback: (status: ComposeVCUpdateStatus) => void) => () => void;

gitStatus: (rootPath: string | null) => Promise<GitStatus>;

gitDetails: (
        rootPath: string | null,
        options?: { limit?: number }
      ) => Promise<{
        ok: boolean;
        branches?: GitBranch[];
        files?: GitChangedFile[];
        /** `git log --graph` lines: "<graph>\t<hash>\t<date>\t<author>\t<subject>" */
        graph?: string[];
        totalCommits?: number;
        shown?: number;
        error?: string;
      }>;

gitAction: (
        rootPath: string | null,
        action: "fetch" | "pull" | "push" | "checkout",
        payload?: { branch?: string }
      ) => Promise<{ ok: boolean; output?: string; error?: string | null }>;

gitAutoCommit: (
        rootPath: string | null,
        options?: { prefix?: string }
      ) => Promise<GitAutoCommitResult>;

gitAutoPush: (rootPath: string | null) => Promise<GitAutoPushResult>;

userDataExport: () => Promise<{
        ok: boolean;
        canceled?: boolean;
        error?: string;
        path?: string;
        backupPath?: string | null;
        files?: number;
        bytes?: number;
        zipBytes?: number;
        createdAt?: string;
      }>;

userDataImport: () => Promise<{
        ok: boolean;
        canceled?: boolean;
        error?: string;
        written?: number;
        skipped?: number;
        bytes?: number;
        backupPath?: string | null;
        restartRequired?: boolean;
        manifest?: Record<string, unknown> | null;
      }>;

appRelaunch: () => Promise<{ ok: boolean }>;

webEngineGetBinding: (chatKey: string) => Promise<{ url: string | null; updatedAt?: number | null; error?: string }>;

webEngineSetBinding: (chatKey: string, url: string) => Promise<{ ok: boolean; url?: string; error?: string }>;

webEngineProbeLocalhost: (rootPath: string | null) => Promise<{ ok: boolean; url: string | null; error?: string }>;

webEngineCopyText: (text: string) => Promise<{ ok: boolean; error?: string }>;

webEngineCaptureScreenshot: (webContentsId: number) => Promise<{ ok: boolean; error?: string }>;

webEngineClearCache: () => Promise<{ ok: boolean; error?: string }>;

omniscoutList: () => Promise<{
        ok: boolean;
        threads?: unknown[];
        activeThreadId?: string | null;
        scopePath?: string | null;
        error?: string;
      }>;

omniscoutLoad: (id: string) => Promise<{ ok: boolean; thread?: unknown; error?: string }>;

omniscoutSave: (thread: unknown) => Promise<{
        ok: boolean;
        summary?: unknown;
        activeThreadId?: string | null;
        error?: string;
      }>;

omniscoutDelete: (id: string) => Promise<{
        ok: boolean;
        activeThreadId?: string | null;
        error?: string;
      }>;

omniscoutSetActive: (id: string | null) => Promise<{ ok: boolean; activeThreadId?: string | null; error?: string }>;

omniscoutTorStatus: (options?: { probeExit?: boolean }) => Promise<{
        ok?: boolean;
        available: boolean;
        host?: string;
        port?: number | null;
        exitIp?: string | null;
        isTor?: boolean | null;
        binary?: string | null;
        error?: string | null;
        hint?: string | null;
      }>;

omniscoutTorStart: () => Promise<{
        ok: boolean;
        started?: boolean;
        alreadyRunning?: boolean;
        available?: boolean;
        port?: number | null;
        exitIp?: string | null;
        pid?: number | null;
        error?: string | null;
        hint?: string | null;
      }>;

setupScan: () => Promise<SetupScanResult>;

setupInstall: (id: SetupComponentId) => Promise<SetupInstallResult>;

setupInstallAll: () => Promise<SetupInstallAllResult>;

setupCancel: (id: SetupComponentId) => Promise<{ ok: boolean; error?: string }>;
}
}
