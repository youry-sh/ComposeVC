export {};

declare global {
interface WindowLopsterPart07 {
searchMcpRegistry: (options?: { query?: string; cursor?: string; limit?: number }) => Promise<{
        registry: string;
        servers: Array<{
          name: string;
          title: string;
          description: string;
          version: string;
          repository: string;
          transport: string;
          packageName: string;
          runtime: string;
          remoteUrl: string;
          raw: unknown;
        }>;
        nextCursor: string | null;
        count: number;
      }>;

installMcpRegistry: (server: unknown, overrides?: { environment?: Record<string, string>; headers?: Record<string, string> }) => Promise<{ installed: boolean; already: boolean; updated?: boolean; server: import("../").McpServer; warnings?: string[] }>;

listProjectMcp: (rootPath: string | null) => Promise<{ rootPath: string | null; serverIds: string[] }>;

mcpWorkspaceRoot: () => Promise<{ ok: boolean; path: string }>;

setProjectMcp: (rootPath: string | null, serverId: string, enabled: boolean) => Promise<{ rootPath: string; serverIds: string[]; server: import("../").McpServer }>;

onMcpChanged: (callback: (payload: Record<string, unknown>) => void) => () => void;
}
}
