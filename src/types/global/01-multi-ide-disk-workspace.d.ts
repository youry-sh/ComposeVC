export {};

declare global {
type MultiIdeDiskWorkspace = {
    id: string;
    /** User-visible name; "" means the rail shows "Workspace N". */
    name?: string;
    activeId?: string | null;
    openIds?: string[];
  };

type MultiIdeDiskSlot = {
    id: string;
    rootPath?: string | null;
    sessionId?: string | null;
    selectedModelId?: string | null;
    agentMode?: string;
    /** Per-panel DeepSeek reasoning effort: off | low | high | max */
    reasoningEffort?: string;
    workspaceId?: string;
    skillScout?: boolean;
  };

type MultiIdeDiskUi = {
    /** Left column (workspaces + chat panels) folded away. */
    railCollapsed?: boolean;
    /** Right column (overview + runners) folded away. */
    asideCollapsed?: boolean;
  };

type MultiIdeDiskState = {
    version?: number;
    updatedAt?: number;
    activeWorkspaceId?: string | null;
    ui?: MultiIdeDiskUi;
    workspaces?: MultiIdeDiskWorkspace[];
    slots?: MultiIdeDiskSlot[];
  };

type LocalAgentOAuthState = {
    running: boolean;
    starting?: boolean;
    /** Public base URL of the OAuth host (its `/mcp` proxies the agent). */
    base: string;
    provider: string;
    error: string;
    /** null = не проверяли, false = адрес пока не отвечает (3004/прогрев). */
    publicOk?: boolean | null;
    mcpPort: number;
    /** Copy-paste fields for a client that wants an OAuth2.0 app. */
    fields: {
      mcpUrl: string;
      authorizationUrl: string;
      tokenUrl: string;
      authUrlParameter: string;
      redirectUri: string;
      clientId: string;
      clientSecret: string;
      scopes: string;
    };
  };

type LocalAgentState = {
    agentDir: string;
    exists: boolean;
    busy: boolean;
    port: number;
    localOk: boolean;
    serverPids: number[];
    tunnelRunning: boolean;
    publicOk: boolean | null;
    running: boolean;
    error: string | null;
    /** Which tunnel served the current URL. */
    tunnelProvider?: "cloudflare" | "ngrok" | null;
    /** Fallback tunnel (used when Cloudflare is blocked by the network). */
    ngrok?: {
      tokenPresent: boolean;
      running: boolean;
      url: string;
      /** Static domain — with it the public URL survives restarts. */
      domain?: string;
      error: string;
    };
    /** Quick-tunnel binary: found on PATH, downloaded into `<agentDir>/bin`, or missing. */
    cloudflared?: {
      installed: boolean;
      source: string;
      path: string;
      version: string;
    };
    connector: {
      name: string;
      url: string;
      transport: string;
      auth: string;
      prefix: string;
      token: string;
      description: string;
    };
    instruction: string;
    /** OAuth2.0 authorization server in front of the MCP (own tunnel). */
    oauth?: LocalAgentOAuthState;
    /** Auto-start OAuth2.0 + ngrok tunnel with ComposeVC. */
    oauthAutoStart?: boolean;
  };

namespace JSX {
    interface IntrinsicElements {
      webview: import("react").DetailedHTMLProps<
        import("react").HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        src?: string;
        partition?: string;
        useragent?: string;
        preload?: string;
        httpreferrer?: string;
        allowpopups?: boolean;
        webpreferences?: string;
      };
    }
  }
}
