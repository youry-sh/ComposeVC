import type { ImportFolderInput, ImportResult, InstallCancelAck, InstallCancelInput, InstallCommitInput, InstallCommitResult, PreviewFileInput, PreviewFileResult, PreviewLockInput, PreviewLockResult, SkillInstallPreparation, SkillOutcome, SkillsFileResult as SkillFileResult, SkillsGetResult as SkillGetResult, SkillsGitCheckResult as SkillGitCheckResult, SkillsInstallCancelResult as SkillInstallCancelResult, SkillsInstallInput, SkillsInstallResult as SkillInstallResult, SkillsListInput, SkillsListResult as SkillListResult, SkillsOkResult as SkillOpenFolderResult, SkillsRemoveResult as SkillRemoveResult, SkillsToggleResult as SkillToggleResult, SkillsTreeResult as SkillTreeResult } from "../../features/skills/skillsApi";
import type { ChatSession, ChatSessionPage, ChatSessionSummary, CompactChatRequest, CompactChatResponse, DuplicateChatSessionResult } from "../";

export {};

declare global {
interface WindowLopsterPart04 {
inlineHintSuggest: (request: {
        text: string;
        caret?: number;
        modelId?: string | null;
        projectName?: string | null;
      }) => Promise<{ ok: boolean; text?: string; model?: string; error?: string }>;

getModelLimits: (modelId: string | null) => Promise<{ context: number | null; output: number | null }>;

sizeworkoutSnapshot: (workspaceId?: string | null) => Promise<{
        ok: boolean;
        workspaces: SizeworkoutWorkspace | SizeworkoutWorkspace[] | null;
      }>;

sizeworkoutUpdate: (input: SizeworkoutUpdate) => Promise<{ ok: boolean; workspace: SizeworkoutWorkspace }>;

sizeworkoutReset: (workspaceId?: string) => Promise<{ ok: boolean; workspace: SizeworkoutWorkspace }>;

onSizeworkoutChanged: (callback: (payload: { ok: boolean; workspace: SizeworkoutWorkspace }) => void) => () => void;

stopGeneration: (
        sessionId?: string | null
      ) => Promise<boolean | { ok: boolean; aborted?: boolean; killReport?: unknown }>;

listRunningChatSessions: (kind?: "coding" | "studio" | null) => Promise<string[]>;

onAgentRunState: (
        callback: (state: { sessionId: string; running: boolean; stopped?: boolean; kind?: "coding" | "studio" }) => void
      ) => () => void;

answerUser: (payload: {
        toolCallId: string;
        answer?: string;
        selected?: string[];
      }) => Promise<{ ok: boolean; error?: string }>;

notifyAgentComplete: (payload: { title?: string; body?: string; force?: boolean; theme?: string }) => Promise<{ shown: boolean; reason?: string; mode?: string }>;

onPlayAgentCompleteSound: (callback: (soundUrl: string) => void) => () => void;

compactChat: (request: CompactChatRequest) => Promise<CompactChatResponse>;

loadChatSession: (rootPath: string | null, sessionId?: string | null) => Promise<ChatSession>;

listChatSessions: (rootPath: string | null) => Promise<ChatSessionSummary[]>;

listChatSessionsPage: (
        rootPath: string | null,
        options?: { page?: number; pageSize?: number; query?: string }
      ) => Promise<ChatSessionPage>;

createChatSession: (
        rootPath: string | null,
        options?: { setActive?: boolean; title?: string }
      ) => Promise<ChatSession>;

listChatBookmarks: () => Promise<Array<{ id: string; chatId: string; name: string; createdAt: number; updatedAt: number }>>;

saveChatBookmark: (bookmark: { chatId: string; name: string }) => Promise<{ id: string; chatId: string; name: string; createdAt: number; updatedAt: number }>;

deleteChatBookmark: (bookmarkId: string) => Promise<{ deleted: boolean }>;

exportChatArchive: (
        rootPath: string | null,
        items: Array<{ chatId: string; name: string }>
      ) => Promise<{
        ok: boolean;
        canceled?: boolean;
        code?: string;
        error?: string;
        path?: string;
        count?: number;
        messages?: number;
        missing?: string[];
      }>;

importChatArchive: (rootPath: string | null) => Promise<{
        ok: boolean;
        canceled?: boolean;
        imported: Array<{
          name: string;
          chatId: string;
          originalId: string;
          status: "imported" | "imported-new-id" | "already";
          messages: number;
          bookmarkId: string;
        }>;
        errors: Array<{ file: string; error: string }>;
      }>;

copyChatSession: (
        rootPath: string | null,
        sessionId: string
      ) => Promise<{ copied: boolean; sessionId?: string; messageCount?: number; error?: string }>;

pasteChatSession: (rootPath: string | null) => Promise<ChatSession | null>;

duplicateChatSession: (
        rootPath: string | null,
        sourceSessionId: string,
        options?: { setActive?: boolean }
      ) => Promise<DuplicateChatSessionResult>;

deleteChatSession: (rootPath: string | null, sessionId: string) => Promise<{ deleted: boolean }>;

updateChatSessionMeta: (
        rootPath: string | null,
        sessionId: string,
        patch: { oneShot?: boolean; title?: string; skillScout?: boolean }
      ) => Promise<ChatSession>;

getChatScrollState: (
        rootPath: string | null,
        sessionId: string
      ) => Promise<{ top: number; atBottom: boolean; updatedAt: number } | null>;

saveChatScrollState: (
        rootPath: string | null,
        sessionId: string,
        position: { top: number; atBottom: boolean }
      ) => Promise<{ ok: boolean; error?: string }>;

clearChatSessionTranscript: (
        rootPath: string | null,
        sessionId: string,
        options?: { oneShot?: boolean; title?: string }
      ) => Promise<ChatSession>;

skillsList: (input?: SkillsListInput) => Promise<SkillListResult>;

skillsGet: (slug: string) => Promise<SkillGetResult>;

skillsFile: (slug: string, relPath: string) => Promise<SkillFileResult>;

skillsTree: (slug: string) => Promise<SkillTreeResult>;

skillsInstall: (
        input: SkillsInstallInput | string
      ) => Promise<SkillInstallResult | SkillOutcome<SkillInstallPreparation>>;

skillsInstallCancel: (
        input: string | InstallCancelInput
      ) => Promise<SkillInstallCancelResult | SkillOutcome<InstallCancelAck>>;

skillsRemove: (slug: string) => Promise<SkillRemoveResult>;

skillsToggle: (slug: string, enabled?: boolean) => Promise<SkillToggleResult>;

skillsOpenFolder: (slug?: string) => Promise<SkillOpenFolderResult>;

skillsGitCheck: () => Promise<SkillGitCheckResult>;

skillsInstallCommit: (
        input: InstallCommitInput
      ) => Promise<SkillOutcome<InstallCommitResult>>;

skillsImportFolder: (input: ImportFolderInput) => Promise<ImportResult>;

skillsPreviewLock: (input: PreviewLockInput) => Promise<SkillOutcome<PreviewLockResult>>;

skillsPreviewFile: (input: PreviewFileInput) => Promise<SkillOutcome<PreviewFileResult>>;
}
}
