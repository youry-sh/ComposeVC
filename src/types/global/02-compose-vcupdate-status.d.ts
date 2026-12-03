export {};

declare global {
interface ComposeVCUpdateStatus {
status:
      | "idle"
      | "dev"
      | "checking"
      | "available"
      | "downloading"
      | "downloaded"
      | "installing"
      | "up-to-date"
      | "error";

currentVersion: string;

version?: string | null;

percent?: number;

transferred?: number;

total?: number;

bytesPerSecond?: number;

releaseNotes?: string;

releaseDate?: string | null;

checkedAt?: number | null;

error?: string | null;

repo?: string;

channel?: "latest" | "beta";

autoCheck?: boolean;

/** False in dev and for Linux installs that are not an AppImage. */
canInstall?: boolean;

installMode?: "auto" | "manual" | "dev";

manualReason?: string | null;

releasesUrl?: string;
}

type SetupComponentId =
    | "python"
    | "git"
    | "go"
    | "rust"
    | "websearch"
    | "node"
    | "java"
    | "ffmpeg"
    | "android";

type SetupPlatform = "win" | "linux" | "mac";

type SetupComponentGroup = "runtime" | "tool" | "3d" | "search";

type SetupComponentIcon =
    | "python"
    | "git"
    | "go"
    | "rust"
    | "search"
    | "node"
    | "java"
    | "ffmpeg"
    | "android";

type SetupComponent = {
    id: SetupComponentId;
    name: string;
    group: SetupComponentGroup;
    blurb: string;
    icon: SetupComponentIcon;
    platformSupport: SetupPlatform[];
    installed: boolean;
    version: string | null;
    path: string | null;
    method?: string | null;
    lastError: string | null;
    lastCheckAt?: number;
    manualUrl: string | null;
    dependsOn: SetupComponentId[];
    /** Компоненты, без которых не обойтись при первом запуске. */
    required?: boolean;
    /** Жёсткие зависимости, без которых установка не имеет смысла. */
    requires?: SetupComponentId[];
  };

type SetupProgressState = "idle" | "checking" | "downloading" | "installing" | "done" | "error" | "already";

type SetupProgress = {
    id: SetupComponentId;
    state: SetupProgressState;
    step: string;
    log: string[];
    percent?: number | null;
    error?: string | null;
    version?: string | null;
    path?: string | null;
  };

type SetupScanResult = {
    ok: boolean;
    platform: SetupPlatform;
    components: SetupComponent[];
    active?: Partial<Record<SetupComponentId, SetupProgress>>;
    scannedAt?: number;
    error?: string;
  };

type SetupInstallResult = {
    ok: boolean;
    alreadyInstalled?: boolean;
    running?: boolean;
    version?: string | null;
    path?: string | null;
    method?: string | null;
    error?: string | null;
    cancelled?: boolean;
    missing?: string[];
    log?: string[];
    manualCommands?: string[];
    job?: SetupProgress | null;
  };
}
