export {};

declare global {
type SetupInstallAllResult = {
    ok: boolean;
    results?: Array<SetupInstallResult & { id: SetupComponentId }>;
    error?: string;
  };

type SetupStateResult = {
    ok: boolean;
    platform: SetupPlatform;
    savedPlatform?: string;
    components: SetupComponent[];
    ui?: { collapsedGroups?: string[] };
    updatedAt?: number;
    error?: string;
  };

type P2pResult<T> = { ok: boolean; error?: string; code?: string } & Partial<T>;
}
