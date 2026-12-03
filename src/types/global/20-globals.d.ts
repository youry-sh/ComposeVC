export {};

declare global {
interface WindowLopsterPart15 {
proxyImportGrokCli: () => Promise<{
        ok: boolean;
        email?: string;
        path?: string | null;
        config?: any;
        error?: string;
        modelsCache?: any;
      }>;

proxyImportGrokTxt: (input: { text: string }) => Promise<{
        ok: boolean;
        email?: string;
        emails?: string[];
        imported?: number;
        refreshed?: number;
        expired?: number;
        path?: string | null;
        config?: any;
        error?: string;
        modelsCache?: any;
      }>;

proxyImportGrokTxtFile: () => Promise<{
        ok: boolean;
        canceled?: boolean;
        email?: string;
        emails?: string[];
        imported?: number;
        refreshed?: number;
        expired?: number;
        path?: string | null;
        config?: any;
        error?: string;
        modelsCache?: any;
      }>;

proxyImportGeminiCli: () => Promise<{
        ok: boolean;
        email?: string;
        path?: string;
        config?: any;
        error?: string;
      }>;

proxySetGeminiCliProject: (input: {
        accountId: string;
        projectId: string;
      }) => Promise<{ ok: boolean; config?: any; error?: string }>;

proxyGrokOauthStart: () => Promise<{
        ok: boolean;
        sessionId?: string;
        status?: string;
        authorizeUrl?: string | null;
        redirectUri?: string | null;
        error?: string;
      }>;

proxyAntigravityOauthStart: () => Promise<{
        ok: boolean;
        sessionId?: string;
        status?: string;
        authorizeUrl?: string | null;
        redirectUri?: string | null;
        providerId?: string;
        error?: string;
      }>;

proxyGeminiCliOauthStart: () => Promise<{
        ok: boolean;
        sessionId?: string;
        status?: string;
        authorizeUrl?: string | null;
        redirectUri?: string | null;
        providerId?: string;
        error?: string;
      }>;

proxyClaudeCodeOauthStart: () => Promise<{
        ok: boolean;
        sessionId?: string;
        status?: string;
        authorizeUrl?: string | null;
        redirectUri?: string | null;
        needsPasteCode?: boolean;
        providerId?: string;
        error?: string;
      }>;

proxyClaudeCodeOauthComplete: (input: {
        sessionId: string;
        code: string;
      }) => Promise<{ ok: boolean; status?: string; email?: string | null; error?: string }>;

proxyImportClaudeCodeCli: () => Promise<{
        ok: boolean;
        email?: string;
        path?: string;
        config?: any;
        error?: string;
      }>;

proxyImportClaudeCodeJson: (text: string) => Promise<{
        ok: boolean;
        email?: string;
        config?: any;
        error?: string;
      }>;

proxyKiroOauthStart: (opts?: {
        region?: string;
        startUrl?: string;
      }) => Promise<{
        ok: boolean;
        sessionId?: string;
        status?: string;
        userCode?: string | null;
        verificationUri?: string | null;
        authorizeUrl?: string | null;
        providerId?: string;
        error?: string;
      }>;

proxyImportKiroToken: (input: {
        refreshToken?: string;
        token?: string;
        text?: string;
        region?: string;
        email?: string;
      }) => Promise<{ ok: boolean; email?: string; config?: any; error?: string }>;
}
}
