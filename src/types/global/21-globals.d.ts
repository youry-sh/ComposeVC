export {};

declare global {
interface WindowLopsterPart16 {
proxyImportKiroCli: () => Promise<{
        ok: boolean;
        email?: string;
        path?: string;
        config?: any;
        error?: string;
      }>;

proxyImportOauthToken: (input: {
        providerId: string;
        accessToken: string;
        refreshToken?: string;
        baseUrl?: string;
        name?: string;
      }) => Promise<{ ok: boolean; accountId?: string; mode?: string; config?: any; error?: string }>;

proxyImportOauthTokens: (input: {
        providerId: string;
        text: string;
      }) => Promise<{
        ok: boolean;
        added?: number;
        updated?: number;
        skipped?: number;
        failed?: number;
        errors?: Array<{ email?: string | null; token?: string | null; error?: string }>;
        config?: any;
        error?: string;
      }>;

proxyImportOauthTokensFile: (input: {
        providerId: string;
      }) => Promise<{
        ok: boolean;
        canceled?: boolean;
        path?: string;
        added?: number;
        updated?: number;
        skipped?: number;
        failed?: number;
        errors?: Array<{ email?: string | null; token?: string | null; error?: string }>;
        config?: any;
        error?: string;
      }>;

proxyOauthStart: (providerId?: string) => Promise<{
        ok: boolean;
        sessionId?: string;
        status?: string;
        userCode?: string | null;
        verificationUri?: string;
        error?: string;
      }>;

proxyOauthStatus: (sessionId: string) => Promise<{
        ok: boolean;
        status?: string;
        userCode?: string | null;
        verificationUri?: string;
        authorizeUrl?: string | null;
        needsPasteCode?: boolean;
        providerId?: string;
        error?: string;
      }>;

proxyOauthCancel: (sessionId: string) => Promise<{ ok: boolean }>;

proxySetRoute: (model: string, route: Record<string, unknown> | null) => Promise<{ ok: boolean; config?: any; error?: string }>;

onProxyLog: (callback: (
        payload:
          | { batch: Array<{ ts: number; level: string; msg: string; model?: string }> }
          | { entry: { ts: number; level: string; msg: string; model?: string } }
          | { ts: number; level: string; msg: string; model?: string }
      ) => void) => () => void;

onProxyOauth: (callback: (payload: any) => void) => () => void;

onProxyConfig: (callback: (payload: any) => void) => () => void;

onProxyUsage: (callback: (payload: any) => void) => () => void;

localAgentGetConfig: () => Promise<{ ok: boolean; agentDir?: string; exists?: boolean }>;

localAgentSetDir: (dir: string) => Promise<{ ok: boolean; agentDir?: string; exists?: boolean }>;

localAgentPickDir: () => Promise<{ ok: boolean; agentDir?: string; exists?: boolean }>;

localAgentStatus: () => Promise<{ ok: boolean; state?: LocalAgentState }>;

localAgentCloudflared: () => Promise<{
        ok: boolean;
        cloudflared?: LocalAgentState["cloudflared"];
        error?: string;
      }>;

localAgentInstallCloudflared: () => Promise<{
        ok: boolean;
        version?: string;
        path?: string;
        state?: LocalAgentState;
        error?: string;
      }>;

onLocalAgentCloudflaredProgress: (
        callback: (payload: {
          phase: "download" | "verify" | "done" | string;
          received?: number;
          total?: number;
          percent?: number;
          version?: string;
        }) => void
      ) => () => void;

onLocalAgentProgress: (
        callback: (payload: { phase: string; text?: string; at?: number }) => void
      ) => () => void;

localAgentStart: () => Promise<{ ok: boolean; state?: LocalAgentState; error?: string }>;

localAgentStop: () => Promise<{ ok: boolean; state?: LocalAgentState }>;

localAgentOauthStart: () => Promise<{ ok: boolean; state?: LocalAgentState; error?: string }>;

localAgentOauthStop: () => Promise<{ ok: boolean; state?: LocalAgentState }>;

localAgentOauthConfig: (patch: {
        redirectUri?: string;
        autoStart?: boolean;
      }) => Promise<{ ok: boolean; state?: LocalAgentState }>;

localAgentSetNgrokToken: (
        token: string
      ) => Promise<{ ok: boolean; state?: LocalAgentState; error?: string }>;

/** Пустая строка сбрасывает домен: следующий запуск даст новый случайный URL. */
localAgentSetNgrokDomain: (
        domain: string
      ) => Promise<{ ok: boolean; state?: LocalAgentState; error?: string }>;

openExternal: (url: string) => Promise<boolean>;

minimize: () => Promise<void>;

toggleMaximize: () => Promise<void>;

close: () => Promise<void>;

openModeWindow: (modeId: string, title?: string) => Promise<{ ok: boolean; reused?: boolean; mode?: string; error?: string }>;

listOpenModeWindows: () => Promise<string[]>;

focusHubWindow: () => Promise<{ ok: boolean; focused?: boolean }>;

onOpenModeWindowsChanged: (callback: (modes: string[]) => void) => () => void;

cliFastGetState: () => Promise<{
        ok: boolean;
        platform: string;
        activeWorkspaceId: string;
        workspaces: Array<{
          id: string;
          name: string;
          iconSeed: number;
          terminals: Array<{
            id: string;
            title: string;
            cwd: string;
            alive: boolean;
            pid: number;
            scrollback: string;
            agentId?: string | null;
            agentName?: string | null;
            agentAccent?: string | null;
            status?: "idle" | "in_progress" | "blocked" | "done" | "errored" | "cancelled";
            statusDetail?: string;
            lastActivityAt?: number;
          }>;
        }>;
      }>;

cliFastEnsure: (id: string, cols?: number, rows?: number) => Promise<{
        ok: boolean;
        id?: string;
        pid?: number;
        cwd?: string;
        scrollback?: string;
        reused?: boolean;
        error?: string;
      }>;

cliFastInput: (id: string, data: string) => void;

cliFastResize: (id: string, cols: number, rows: number) => void;

cliFastCreate: (options?: { title?: string; cwd?: string; workspaceId?: string }) => Promise<{
        ok: boolean;
        workspaceId?: string;
        terminal?: { id: string; title: string; cwd: string; alive: boolean; pid: number; scrollback: string };
      }>;

cliFastRemove: (id: string) => Promise<{ ok: boolean; id?: string; workspaceId?: string; error?: string }>;

cliFastReorder: (ids: string[], workspaceId?: string) => Promise<{ ok: boolean; error?: string }>;

cliFastRename: (id: string, title: string) => Promise<{ ok: boolean; id?: string; title?: string; error?: string }>;

cliFastSetCwd: (id: string, cwd: string) => Promise<{ ok: boolean; id?: string; cwd?: string; error?: string }>;

cliFastClear: (id: string) => Promise<{ ok: boolean; id?: string; error?: string }>;

cliFastRestart: (id: string) => Promise<{ ok: boolean; id?: string; pid?: number; cwd?: string; scrollback?: string; error?: string }>;

cliFastResetGrid: (count?: number, workspaceId?: string) => Promise<{
        ok: boolean;
        platform: string;
        activeWorkspaceId: string;
        workspaces: Array<{
          id: string;
          name: string;
          iconSeed: number;
          terminals: Array<{
            id: string;
            title: string;
            cwd: string;
            alive: boolean;
            pid: number;
            scrollback: string;
            agentId?: string | null;
            agentName?: string | null;
            agentAccent?: string | null;
            status?: "idle" | "in_progress" | "blocked" | "done" | "errored" | "cancelled";
            statusDetail?: string;
            lastActivityAt?: number;
          }>;
        }>;
      }>;

cliFastSetActiveWorkspace: (wsId: string) => Promise<{ ok: boolean; activeWorkspaceId?: string; error?: string }>;

cliFastCreateWorkspace: (name?: string) => Promise<{
        ok: boolean;
        activeWorkspaceId?: string;
        workspace?: {
          id: string;
          name: string;
          iconSeed: number;
          terminals: Array<{
            id: string;
            title: string;
            cwd: string;
            alive: boolean;
            pid: number;
            scrollback: string;
            agentId?: string | null;
            agentName?: string | null;
            agentAccent?: string | null;
            status?: "idle" | "in_progress" | "blocked" | "done" | "errored" | "cancelled";
            statusDetail?: string;
            lastActivityAt?: number;
          }>;
        };
      }>;

cliFastRemoveWorkspace: (wsId: string) => Promise<{ ok: boolean; id?: string; activeWorkspaceId?: string; error?: string }>;

cliFastRenameWorkspace: (wsId: string, name: string) => Promise<{ ok: boolean; id?: string; name?: string; error?: string }>;

onCliFastData: (callback: (payload: { id: string; data: string }) => void) => () => void;

onCliFastExit: (callback: (payload: { id: string; exitCode: number }) => void) => () => void;

onCliFastStatus: (callback: (payload: {
        id: string;
        agentId: string | null;
        agentName: string | null;
        agentAccent: string | null;
        status: "idle" | "in_progress" | "blocked" | "done" | "errored" | "cancelled";
        statusDetail: string;
        lastActivityAt: number;
      }) => void) => () => void;

cliFastAgentsScan: () => Promise<{
        ok: boolean;
        runtime: {
          platform: string;
          node: boolean;
          npm: boolean;
          python: boolean;
          pip: boolean;
          git: boolean;
          curl: boolean;
        };
        agents: Array<{
          id: string;
          name: string;
          category: string;
          runtime: string;
          binaries: string[];
          runCmd: string;
          accent: string;
          description: string;
          installWin: string;
          installLinux: string;
          installed: boolean;
          installedPath: string;
        }>;
      }>;

cliFastAgentsInstall: (ids: string[]) => Promise<{
        ok: boolean;
        started?: string[];
        error?: string;
      }>;

cliFastAgentsInstallStatus: () => Promise<{
        ok: boolean;
        activeIds: string[];
        jobs: Array<{
          id: string;
          name: string;
          status: "running" | "done" | "error" | "canceled";
          progress: number;
          logs: string[];
        }>;
      }>;

cliFastAgentsCancelInstall: (agentId?: string) => Promise<{ ok: boolean }>;

cliFastConfigsScanAll: () => Promise<{
        ok: boolean;
        items: Array<{
          id: string;
          name: string;
          accent: string;
          runCmd: string;
          installed: boolean;
          hasExistingConfig: boolean;
          files: Array<{
            path: string;
            name: string;
            exists: boolean;
            size: number;
            mtimeMs: number;
            format: string;
            defaultTemplate: string;
          }>;
        }>;
      }>;

cliFastConfigsFind: (agentId: string) => Promise<{
        ok: boolean;
        agentId: string;
        files: Array<{
          path: string;
          name: string;
          exists: boolean;
          size: number;
          mtimeMs: number;
          format: string;
          defaultTemplate: string;
        }>;
      }>;

cliFastConfigRead: (filePath: string) => Promise<{
        ok: boolean;
        exists?: boolean;
        path?: string;
        content?: string;
        format?: string;
        mtimeMs?: number;
        error?: string;
      }>;

cliFastConfigWrite: (filePath: string, content: string) => Promise<{
        ok: boolean;
        path?: string;
        size?: number;
        mtimeMs?: number;
        error?: string;
      }>;

onCliFastInstallProgress: (callback: (payload: {
        activeIds?: string[];
        jobs?: Array<{
          id: string;
          name: string;
          status: "running" | "done" | "error" | "canceled";
          progress: number;
          logs: string[];
        }>;
        agentId?: string;
        line?: string;
        finished?: boolean;
      }) => void) => () => void;

getWorkerPoolStats: () => Promise<{
        ok: boolean;
        stats?: {
          maxWorkers: number;
          activeWorkers: number;
          runningWorkers: number;
          busyWorkers: number;
          pendingTasks: number;
          poolReady: boolean;
        };
      }>;

hubGetSettings: () => Promise<{
        ok: boolean;
        settings: Record<string, boolean>;
      }>;

hubUpdateSettings: (patch: Record<string, boolean>) => Promise<{
        ok: boolean;
        settings: Record<string, boolean>;
      }>;

telemetryGetFullStats: () => Promise<{
        ok: boolean;
        telemetry: {
          firstSeenAt: number;
          updatedAt: number;
          bio: string;
          appStarts: number;
          proxyStarts: number;
          cliFastOpens: number;
          cliFastTerminalsCreated: number;
          codingOpens: number;
          chatRuns: number;
          hourlyActivity: number[];
          topAgents: Array<{ id: string; name: string; accent: string; count: number; lastAt: number }>;
          topCommands: Array<{ command: string; count: number; lastAt: number }>;
          daily: Record<string, { proxyStarts: number; cliCommands: number; cliAgents: number; chatRuns: number; opens: number }>;
        };
        usage?: {
          counters?: {
            filesCreated?: number;
            linesAdded?: number;
            linesRemoved?: number;
            terminalsOpened?: number;
            toolCalls?: number;
            toolErrors?: number;
            userPromptChars?: number;
            userPrompts?: number;
          };
          tools?: Array<{ name: string; calls: number; errors: number }> | Record<string, { calls: number; errors: number }>;
          daily?: Record<string, { toolCalls: number; promptChars: number; filesCreated: number; linesAdded: number; linesRemoved: number; terminals: number }>;
        } | null;
      }>;
telemetryRecordModeOpen: (modeId: string) => Promise<{ ok: boolean }>;
telemetrySetBio: (bio: string) => Promise<{ ok: boolean; bio: string }>;
telemetryResetStats: () => Promise<{ ok: boolean }>;
}
}
