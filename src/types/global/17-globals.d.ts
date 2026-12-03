import type { AgentToolProgress, FileNode, ProjectSearchResult } from "../";

export {};

declare global {
interface WindowLopsterPart12 {
saveAutoInsert: (data: {
        /** Atomic edit applied by the main process (preferred over whole arrays). */
        op?:
          | { type: "setPanel"; panelId: string; enabled: boolean }
          | { type: "add"; text: string }
          | { type: "remove"; index: number; text: string }
          | { type: "setMessage"; index: number; text: string; enabled: boolean };
        enabled?: boolean;
        messages?: string[];
        messageEnabled?: boolean[];
        /** Revision the caller edited; a stale value is rejected as a conflict. */
        rev?: number;
      }) => Promise<{
        ok: boolean;
        conflict: boolean;
        store: {
          enabled: boolean;
          messages: string[];
          messageEnabled?: boolean[];
          sessions?: Record<string, { enabled: boolean }>;
          panels?: Record<string, { enabled: boolean }>;
          rev?: number;
        };
      } | boolean>;

onAutoInsertChanged: (
        callback: (store: {
          enabled: boolean;
          messages: string[];
          messageEnabled?: boolean[];
          sessions?: Record<string, { enabled: boolean }>;
          panels?: Record<string, { enabled: boolean }>;
          rev?: number;
        } | null) => void
      ) => () => void;

readWorkClock: () => Promise<{ ok: boolean; clock: WorkClockSnapshot }>;

updateWorkClock: (input: {
        action: "start" | "pause" | "resume" | "extend" | "reset" | "duration";
        durationMs?: number;
        addMs?: number;
      }) => Promise<{ ok: boolean; action?: string; clock: WorkClockSnapshot }>;

onWorkClockChanged: (callback: (clock: WorkClockSnapshot | null) => void) => () => void;

onDeskPrompt: (callback: (payload: { text?: string }) => void) => () => void;

onDeskClear: (callback: () => void) => () => void;

deskReply: (payload: { text?: string; context?: string }) => void;

onAgentProgress: (callback: (progress: AgentToolProgress) => void) => () => void;

getWorkTimer: () => Promise<{
        set: boolean;
        active: boolean;
        startedAt: number | null;
        deadlineAt: number | null;
        totalMinutes: number | null;
        sessionId: string | null;
        remainingSeconds: number;
        remainingMinutes: number;
        elapsedSeconds: number;
      }>;

getBackgroundTasks: (sessionId: string | null) => Promise<{
        ok: boolean;
        tasks: Array<{
          id: string;
          pid: number;
          command: string;
          cwd: string;
          sessionId: string | null;
          startedAt: number;
          logFile: string | null;
        }>;
      }>;

killBackgroundTask: (id: string) => Promise<{ ok: boolean; id?: string; pid?: number; error?: string }>;

onBackgroundTasksChanged: (callback: (payload: unknown) => void) => () => void;

openFolder: () => Promise<FileNode | null>;

readFolder: (rootPath: string) => Promise<FileNode>;

searchProject: (rootPath: string, query: string) => Promise<ProjectSearchResult[]>;

readFile: (filePath: string) => Promise<string>;

readMediaFile: (filePath: string) => Promise<{ dataUrl: string; mimeType: string; size: number }>;

writeFile: (filePath: string, content: string) => Promise<boolean>;

createFile: (parentPath: string, name: string) => Promise<string>;

createFolder: (parentPath: string, name: string) => Promise<string>;

deletePath: (targetPath: string) => Promise<boolean>;

movePath: (sourcePath: string, targetFolderPath: string) => Promise<string>;

cvcStatus: (rootPath: string | null) => Promise<{
        ok: boolean;
        projectId?: string | null;
        readOnly?: boolean;
        settings?: Record<string, unknown>;
        counts?: Record<string, number>;
        historyDir?: string | null;
        error?: string;
      }>;

cvcList: (
        rootPath: string | null,
        opts?: { path?: string | null; limit?: number; offset?: number }
      ) => Promise<{
        ok: boolean;
        revisions: any[];
        total: number;
        summary?: { todayFiles: number; todayAgentFiles: number };
        error?: string;
      }>;

cvcDiff: (
        rootPath: string | null,
        opts: { revisionId: string; path: string }
      ) => Promise<{
        ok: boolean;
        path?: string;
        binary?: boolean;
        unified?: string;
        stats?: { added: number; removed: number };
        oldSize?: number;
        newSize?: number;
        error?: string;
      }>;
}
}
