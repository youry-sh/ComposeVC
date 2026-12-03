export {};

declare global {
interface WindowLopsterPart06 {
pathForFile: (file: File) => string;

estimateContextTokens: (rootPath: string | null, projectName?: string, panelId?: string) => Promise<number>;

listMcpServers: () => Promise<import("../").McpServer[]>;

addMcpServer: (input: Partial<import("../").McpServer> & { name: string }) => Promise<import("../").McpServer>;

updateMcpServer: (id: string, patch: Partial<import("../").McpServer>) => Promise<import("../").McpServer>;

removeMcpServer: (id: string) => Promise<{ deleted: boolean; server?: import("../").McpServer }>;

connectMcpServer: (id: string) => Promise<{ server: import("../").McpServer; tools: import("../").McpToolInfo[] }>;

disconnectMcpServer: (id: string) => Promise<{ disconnected: boolean; name: string }>;

refreshMcpServer: (id: string) => Promise<{ server: import("../").McpServer; tools: import("../").McpToolInfo[] }>;

inspectMcpServer: (id: string) => Promise<Record<string, unknown>>;

importMcpConfig: (config: string | Record<string, unknown>, options?: { overwrite?: boolean }) => Promise<{ imported: number; servers: import("../").McpServer[] }>;
}
}
