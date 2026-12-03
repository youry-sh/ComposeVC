

type ProviderMeta = {
  id: string;
  name: string;
  wireFormat: string;
  defaultBaseUrl: string;
  description?: string;
  supportsOauth?: boolean;
  supportsApiKey?: boolean;
  supportsCliImport?: boolean;
  modelTag?: string;
  alias?: string;
  consoleUrl?: string | null;
  custom?: boolean;
  isCustom?: boolean;
};


type ModelRow = {
  id: string;
  bareId?: string;
  taggedId?: string;
  name?: string;
  owned_by?: string;
  kind?: string;
  created?: number | null;
  source?: string;
  providerId?: string;
};


type LogEntry = { ts: number; level: string; msg: string; model?: string };


type OauthUi = {
  sessionId: string;
  userCode: string | null;
  verificationUri: string;
  status: string;
  error?: string | null;
  needsPasteCode?: boolean;
  providerId?: string;
  authorizeUrl?: string | null;
} | null;


const pxBtn = "proxy-action";

const pxGhost = "proxy-action proxy-action-ghost";

const pxQuiet = "proxy-action proxy-action-quiet";

const pxSolid = "proxy-action theme-primary";

const pxSeg = "proxy-seg";

const pxInput =
  "h-7 px-2.5 rounded-none theme-input text-[11px] outline-none placeholder:text-ink-500";

const pxHairline = "theme-hairline";
export { pxBtn, pxGhost, pxQuiet, pxSolid, pxSeg, pxInput, pxHairline };
export type { ProviderMeta, ModelRow, LogEntry, OauthUi };
