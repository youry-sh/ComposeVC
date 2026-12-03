import type { ProfileFlags, ProfileRecord, ProfileSetAssetResult, ProfileSnapshot } from "../profile";

export {};

declare global {
interface WindowLopsterPart17 {
getSystemMetrics: () => Promise<{
		    ok: boolean;
		    rss?: number;
		    heapUsed?: number;
		    heapTotal?: number;
		    external?: number;
		    workingSetBytes?: number;
		    uptimeSec?: number;
		    totalRuntimeSec?: number;
		    error?: string;
			  }>;

usageGetSnapshot: () => Promise<{
        ok: boolean;
        error?: string;
        usage: {
          v: number;
          createdAt: string;
          updatedAt: string;
          counters: {
            filesCreated: number;
            linesAdded: number;
            linesRemoved: number;
            terminalsOpened: number;
            toolCalls: number;
            toolErrors: number;
            userPromptChars: number;
            userPrompts: number;
          };
          tools: Array<{ name: string; calls: number; errors: number }>;
          daily: Array<{
            date: string;
            toolCalls: number;
            promptChars: number;
            filesCreated: number;
            linesAdded: number;
            linesRemoved: number;
            terminals: number;
          }>;
        };
        runtime: {
          totalRuntimeSec: number;
          uptimeSec: number;
          sessions: number;
        };
      }>;

profileGetSnapshot: (
        input?: { preset?: "90d" | "1y" | "all" } | { range?: string } | string | null
      ) => Promise<ProfileSnapshot>;

profileSetNick: (input: { nick: string | null }) => Promise<{
        ok: boolean;
        profile?: ProfileRecord;
        error?: string;
      }>;

profileSetAsset: (input: { kind: "avatar" | "banner" }) => Promise<ProfileSetAssetResult>;

profileClearAsset: (input: { kind: "avatar" | "banner" }) => Promise<{
        ok: boolean;
        profile?: ProfileRecord;
        error?: string;
      }>;

profileSetFlags: (patch: Partial<ProfileFlags>) => Promise<{
        ok: boolean;
        profile?: ProfileRecord;
        error?: string;
      }>;

profileGetUiState: () => Promise<{
        ok: boolean;
        activeTabId?: string | null;
        migrated?: boolean;
        error?: string;
      }>;

profileSetUiState: (input: { activeTabId: string }) => Promise<{
        ok: boolean;
        activeTabId?: string;
        error?: string;
      }>;

profileInitUiState: (input: { legacyActivePanel?: string | null }) => Promise<{
        ok: boolean;
        activeTabId?: string;
        migrated?: boolean;
        notifiedInvalidTab?: boolean;
        error?: string;
      }>;

onProfileChanged: (callback: (payload: { type?: string }) => void) => () => void;

kernelSettingsGet: () => Promise<{
        ok: boolean;
        settings: { version: number; disabled: string[] };
        error?: string;
      }>;

kernelSettingsSet: (patch: { disabled?: string[] }) => Promise<{
        ok: boolean;
        settings: { version: number; disabled: string[] };
        error?: string;
      }>;
}
}
