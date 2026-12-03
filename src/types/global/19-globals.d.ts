export {};

declare global {
interface WindowLopsterPart14 {
proxyGetUsageStats: () => Promise<{
        ok: boolean;
        usage?: {
          totals?: {
            requests?: string;
            promptTokens?: string;
            completionTokens?: string;
            totalTokens?: string;
            streamRequests?: string;
            jsonRequests?: string;
            errorRequests?: string;
          };
          models?: Array<{
            id: string;
            requests?: string;
            promptTokens?: string;
            completionTokens?: string;
            totalTokens?: string;
            streamRequests?: string;
            jsonRequests?: string;
            errorRequests?: string;
          }>;
          providers?: Array<{
            id: string;
            requests?: string;
            promptTokens?: string;
            completionTokens?: string;
            totalTokens?: string;
            streamRequests?: string;
            jsonRequests?: string;
            errorRequests?: string;
          }>;
          modelCount?: number;
          providerCount?: number;
          updatedAt?: number;
          createdAt?: number;
        };
        error?: string;
      }>;

proxyResetUsageStats: () => Promise<{ ok: boolean; usage?: any; error?: string }>;

proxyTraffic: () => Promise<{
        ok: boolean;
        /** Milliseconds since the snapshot was last written; null when absent. */
        ageMs?: number | null;
        traffic?: {
          version?: number;
          running?: boolean;
          updatedAt?: number;
          ok?: number;
          err?: number;
          open?: Array<{
            id: number;
            provider?: string;
            mode?: string;
            model?: string;
            label?: string;
            index?: number;
            total?: number;
            startedAt?: number;
          }>;
          recent?: Array<{
            id: number;
            model?: string;
            label?: string;
            provider?: string;
            ms?: number;
            ok?: boolean;
            at?: number;
          }>;
          /** Attempt start timestamps of the last ~2 minutes. */
          starts?: number[];
        };
      }>;

proxyClearAccountQuota: (accountId: string) => Promise<{
        ok: boolean;
        account?: any;
        config?: any;
        status?: any;
        stillBlocked?: boolean;
        error?: string;
      }>;

proxyRoutingStatus: () => Promise<{
        ok: boolean;
        statuses?: Record<string, any>;
        accounts?: any[];
        error?: string;
      }>;

proxyListModels: (opts?: {
        providerId?: string;
        accountId?: string | null;
        chatOnly?: boolean;
        refreshLive?: boolean;
      }) => Promise<{
        ok: boolean;
        source?: string;
        sources?: string[];
        models?: Array<{
          id: string;
          owned_by?: string;
          kind?: string;
          created?: number | null;
          source?: string;
        }>;
        count?: number;
        warning?: string;
        error?: string;
      }>;

proxyServedModels: () => Promise<{
        ok: boolean;
        models?: Array<{ id: string; owned_by?: string; kind?: string; source?: string }>;
        providers?: string[];
        warnings?: string[];
        error?: string;
      }>;

proxyAddModel: (input: {
        providerId?: string;
        id?: string;
        model?: string;
        kind?: string;
      }) => Promise<{ ok: boolean; models?: any[]; error?: string; warning?: string; source?: string }>;

proxyRemoveModel: (input: {
        providerId?: string;
        id?: string;
        model?: string;
      }) => Promise<{ ok: boolean; models?: any[]; error?: string }>;
}
}
