import type { AddToIndexInput, AddToIndexResult, RemoveRecordInput, RemoveRecordResult, SkillOutcome, SkillsProgressEvent } from "../../features/skills/skillsApi";
import type { DevInspectCaptureInput, DevInspectCaptureResult, DevInspectLocateInput, DevInspectLocateResult, DevInspectProgress, DevInspectRunInput, DevInspectRunResult, DevInspectSettingsResult } from "../../features/devinspector/types";

export {};

declare global {
interface WindowLopsterPart05 {
skillsAddToIndex: (input: AddToIndexInput) => Promise<SkillOutcome<AddToIndexResult>>;

skillsRemoveRecord: (input: RemoveRecordInput) => Promise<SkillOutcome<RemoveRecordResult>>;

skillsScout: (input: {
        task: string;
        rootPath?: string | null;
        sessionId?: string | null;
        panelId?: string | null;
        chunkSize?: number;
      }) => Promise<{
        ok: boolean;
        data?: {
          recommended: {
            slug: string;
            name?: string;
            description?: string;
            why?: string;
          }[];
          considered?: number;
          total?: number;
          chunks?: number;
        };
        error?: { code?: string; message?: string };
      }>;

skillsSearch: (input: { query?: string; limit?: number }) => Promise<{
        ok: boolean;
        results: { slug: string; name: string; description: string }[];
        error?: { code?: string; message?: string };
      }>;

skillsMention: (input: { slugs: string[] }) => Promise<{
        ok: boolean;
        skills: {
          slug: string;
          name?: string;
          root?: string;
          markdown?: string;
          files?: string[];
          error?: unknown;
        }[];
        error?: { code?: string; message?: string };
      }>;

onSkillsProgress: (callback: (event: SkillsProgressEvent) => void) => () => void;

devInspectSettingsGet: () => Promise<DevInspectSettingsResult>;

devInspectSettingsSet: (patch: {
        modelId?: string;
        skills?: string[];
      }) => Promise<{ ok: boolean; settings?: DevInspectSettingsResult["settings"]; error?: string }>;

devInspectLocate: (input: DevInspectLocateInput) => Promise<DevInspectLocateResult>;

devInspectCapture: (input: DevInspectCaptureInput) => Promise<DevInspectCaptureResult>;

devInspectRun: (input: DevInspectRunInput) => Promise<DevInspectRunResult>;

devInspectStop: (requestId: string) => Promise<{ ok: boolean; error?: string }>;

onDevInspectProgress: (callback: (payload: DevInspectProgress) => void) => () => void;

promptsList: () => Promise<{        version: number;
        createdAt: number;
        updatedAt: number;
        prompts: Array<{ id: string; title: string; text: string; createdAt: number; updatedAt: number }>;
        error?: string;
      }>;

promptsCreate: (input: { title: string; text: string }) => Promise<{ id: string; title: string; text: string; createdAt: number; updatedAt: number }>;

promptsUpdate: (id: string, patch: { title?: string; text?: string }) => Promise<{ id: string; title: string; text: string; createdAt: number; updatedAt: number }>;

promptsDelete: (id: string) => Promise<{ deleted: boolean; id?: string }>;

promptsCopy: (id: string) => Promise<{ ok: boolean; title?: string; error?: string }>;

onPromptsChanged: (callback: (payload: { type?: string }) => void) => () => void;
}
}
