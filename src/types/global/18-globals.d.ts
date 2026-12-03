export {};

declare global {
interface WindowLopsterPart13 {
cvcSnapshot: (
        rootPath: string | null,
        opts?: { note?: string | null }
      ) => Promise<{ ok: boolean; created?: boolean; revisionId?: string | null; filesCount?: number; skippedCount?: number; error?: string }>;

cvcRevertFile: (
        rootPath: string | null,
        opts: { revisionId: string; path: string; mode?: "check" | "overwrite" | "save-then-revert" }
      ) => Promise<{ ok: boolean; conflict?: boolean; revisionId?: string; path?: string; error?: string }>;

cvcRevertRevision: (
        rootPath: string | null,
        opts: { revisionId: string; alsoDeleteNew?: boolean }
      ) => Promise<{
        ok: boolean;
        revisionId?: string;
        restored?: number;
        deleted?: number;
        skipped?: number;
        failed?: any[];
        complete?: boolean;
        error?: string;
      }>;

cvcUndo: (rootPath: string | null) => Promise<{ ok: boolean; revisionId?: string; restored?: number; error?: string }>;

cvcRebuild: (rootPath: string | null) => Promise<{ ok: boolean; count?: number; ms?: number; error?: string }>;

cvcCleanup: (rootPath: string | null) => Promise<{ ok: boolean; removed?: number; freedBytes?: number; error?: string }>;

cvcOpenFolder: (rootPath: string | null) => Promise<{ ok: boolean; path?: string; error?: string }>;

onCvcChanged: (callback: (payload: { rootPath?: string | null }) => void) => () => void;

proxyGetConfig: () => Promise<{ ok: boolean; config?: any; status?: any }>;

proxySaveConfig: (patch: Record<string, unknown>) => Promise<{
        ok: boolean;
        config?: any;
        status?: any;
        tunnel?: any;
        error?: string;
      }>;

proxyStart: (opts?: { host?: string; port?: number }) => Promise<{ ok: boolean; status?: any; error?: string }>;

proxyStop: () => Promise<{ ok: boolean; status?: any; error?: string }>;

proxyStatus: () => Promise<{ ok: boolean; status?: any; logs?: any[] }>;

proxyNgrokStatus: () => Promise<{ ok: boolean; ngrok?: any; status?: any }>;

proxyNgrokRestart: () => Promise<{ ok: boolean; tunnel?: any; status?: any; error?: string }>;

proxyCreateKey: (
        label?: string,
        limits?: { dailyRequests?: number; dailyTokens?: number; allowedModels?: string[] } | null
      ) => Promise<{ ok: boolean; key?: any; config?: any; error?: string }>;

proxyDeleteKey: (keyId: string) => Promise<{ ok: boolean; config?: any }>;

proxyToggleKey: (keyId: string, enabled: boolean) => Promise<{ ok: boolean; config?: any }>;

proxyUpdateKey: (
        keyId: string,
        patch: { label?: string; enabled?: boolean; limits?: { dailyRequests?: number; dailyTokens?: number; allowedModels?: string[] } }
      ) => Promise<{ ok: boolean; config?: any; error?: string }>;

proxyKeyUsage: () => Promise<{
        ok: boolean;
        keys?: Array<{
          id: string;
          requests: string;
          totalTokens: string;
          promptTokens: string;
          completionTokens: string;
          errorRequests: string;
          day: string;
        }>;
        error?: string;
      }>;

proxyResetKeyUsage: (keyId: string) => Promise<{ ok: boolean; error?: string }>;

proxyListProviders: () => Promise<{ ok: boolean; providers?: any[]; converters?: string[] }>;

proxyAddCustomProvider: (input: {
        name?: string;
        baseUrl?: string;
        endpoint?: string;
        modelTag?: string;
        id?: string;
        models?: string | string[];
        model?: string;
        description?: string;
      }) => Promise<{
        ok: boolean;
        providerId?: string;
        provider?: any;
        config?: any;
        providers?: any[];
        error?: string;
      }>;

proxyUpdateCustomProvider: (input: Record<string, unknown>) => Promise<{
        ok: boolean;
        config?: any;
        providers?: any[];
        error?: string;
      }>;

proxyDeleteCustomProvider: (providerId: string) => Promise<{
        ok: boolean;
        config?: any;
        providers?: any[];
        error?: string;
      }>;

proxyUpsertConnection: (input: Record<string, unknown>) => Promise<{ ok: boolean; connectionId?: string; config?: any; error?: string }>;

proxyDeleteConnection: (id: string) => Promise<{ ok: boolean; config?: any }>;

proxyAddApiKeyAccount: (input: Record<string, unknown>) => Promise<{
        ok: boolean;
        accountId?: string;
        config?: any;
        error?: string;
        duplicateKey?: boolean;
        duplicateCount?: number;
        duplicateProviders?: string[];
      }>;

proxyDeleteAccount: (id: string) => Promise<{ ok: boolean; config?: any }>;

proxyRefreshUsage: (accountId?: string | null) => Promise<{ ok: boolean; account?: any; config?: any; error?: string }>;
}
}
