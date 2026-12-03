import type { WebSearchConfig, WebSearchTestResult, GlobalMemorySettings, GlobalMemoryStats, GlobalMemoryGraph, ProviderConfig, RunnerJob, RunnerTrashEntry } from "../";

export {};

declare global {
interface WindowLopsterPart02 {
setupState: () => Promise<SetupStateResult>;

setupOpenManual: (id: SetupComponentId) => Promise<{ ok: boolean; url?: string; error?: string }>;

setupOpenDownloads: () => Promise<{ ok: boolean; path?: string; error?: string }>;

onSetupProgress: (callback: (progress: SetupProgress) => void) => () => void;

multiIdeLoadState: () => Promise<MultiIdeDiskState>;

multiIdeSaveState: (patch: {
        slots?: MultiIdeDiskSlot[];
        workspaces?: MultiIdeDiskWorkspace[];
        activeWorkspaceId?: string | null;
        ui?: MultiIdeDiskUi;
      }) => Promise<{ ok: boolean; state?: MultiIdeDiskState; error?: string }>;

multiIdeLoadStateSync: () => MultiIdeDiskState;

multiIdeSaveStateSync: (patch: {
        slots?: MultiIdeDiskSlot[];
        workspaces?: MultiIdeDiskWorkspace[];
        activeWorkspaceId?: string | null;
        ui?: MultiIdeDiskUi;
      }) => { ok: boolean; state?: MultiIdeDiskState; error?: string };

onOpenChatSwitcher: (callback: () => void) => () => void;

onFoldWebDock: (callback: () => void) => () => void;

onShellHotkey: (
        callback: (
          payload:
            | {
                type: "panel";
                panel:
                  | "multiide"
                  | "webengine"
                  | "runner";
              }
            | { type: "toggle"; target: "search" | "settings" | "prompts" }
        ) => void
      ) => () => void;

readProviderConfig: () => Promise<ProviderConfig>;

writeProviderConfig: (config: ProviderConfig) => Promise<ProviderConfig>;

readWebSearchConfig: () => Promise<WebSearchConfig>;

readGlobalMemorySettings: () => Promise<GlobalMemorySettings>;

writeGlobalMemorySettings: (patch: Partial<GlobalMemorySettings>) => Promise<GlobalMemorySettings | { ok: false; error: string }>;

globalMemoryStats: () => Promise<GlobalMemoryStats | { ok: false; error: string }>;

globalMemoryGraph: () => Promise<GlobalMemoryGraph | { ok: false; error: string }>;

openGlobalMemoryFolder: () => Promise<{ ok: boolean; error?: string; path?: string }>;

writeWebSearchConfig: (config: Partial<WebSearchConfig>) => Promise<WebSearchConfig>;

testWebSearch: (engine: "jina" | "parallel") => Promise<WebSearchTestResult>;

listRunners: () => Promise<{ ok: boolean; runners?: RunnerJob[]; error?: string }>;

getRunner: (id: string) => Promise<{ ok: boolean; runner?: RunnerJob; error?: string }>;

createRunner: (input: {
        name?: string;
        prompt?: string;
        modelId?: string;
        rootPath?: string | null;
        projectName?: string | null;
        enabled?: boolean;
        trigger?: { type?: string; intervalMinutes?: number; times?: string[]; days?: number[]; at?: number };
        maxRetries?: number;
      }) => Promise<{ ok: boolean; runner?: RunnerJob; error?: string }>;

updateRunner: (
        id: string,
        patch: {
          name?: string;
          prompt?: string;
          modelId?: string;
          rootPath?: string | null;
          projectName?: string | null;
          enabled?: boolean;
          trigger?: { type?: string; intervalMinutes?: number; times?: string[]; days?: number[]; at?: number };
          maxRetries?: number;
        }
      ) => Promise<{ ok: boolean; runner?: RunnerJob; error?: string }>;

deleteRunner: (
        id: string,
        opts?: {
          /** true = permanently remove `<id>.json` + reports; omitted/false = soft delete (M7). */
          hard?: boolean;
          /**
           * Name of the trash row (`runners/.trash/<entryName>/`, `<id>-<ts>`) to remove
           * instead of looking the runner up by `id` (see `listDeletedRunners`).
           */
          entryName?: string;
        }
      ) => Promise<{ ok: boolean; error?: string }>;

listDeletedRunners: () => Promise<{
        ok: boolean;
        entries?: RunnerTrashEntry[];
        runners?: RunnerTrashEntry[];
        error?: string;
      }>;

restoreRunner: (id: string) => Promise<{
        ok: boolean;
        runner?: RunnerJob;
        error?: string;
      }>;

hideRunnerReport: (runnerId: string, reportId: string) => Promise<{
        ok: boolean;
        error?: string;
      }>;

unhideRunnerReport: (runnerId: string, reportId: string) => Promise<{
        ok: boolean;
        error?: string;
      }>;

openRunnerLogs: () => Promise<{ ok: boolean; error?: string }>;
}
}
