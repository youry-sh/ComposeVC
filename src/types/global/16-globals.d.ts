
export {};

declare global {
interface WindowLopsterPart11 {
readInstructions: (
        rootPath: string | null,
        panelId?: string | null
      ) => Promise<{
        global: string;
        /** Effective project instructions for this panel (isolated text when the lever is on). */
        project: string;
        sharedProject?: string;
        panelProject?: string;
        isolated?: boolean;
      }>;

saveGlobalInstructions: (content: string) => Promise<boolean>;

saveProjectInstructions: (
        rootPath: string | null,
        content: string
      ) => Promise<boolean>;

savePanelInstructions: (
        rootPath: string | null,
        panelId: string | null,
        content: string,
        isolated?: boolean
      ) => Promise<unknown>;

injectChatMessage: (
        sessionId: string,
        item: {
          id: string;
          text: string;
          content: unknown;
          images?: unknown;
        }
      ) => Promise<{ ok?: boolean } | undefined>;

listToolCatalog: (rootPath: string | null) => Promise<
        Array<{
          name: string;
          description?: string;
          group?: string;
          source?: string;
          [key: string]: unknown;
        }>
      >;

readAutoInsertStore: () => Promise<unknown>;
}
}
