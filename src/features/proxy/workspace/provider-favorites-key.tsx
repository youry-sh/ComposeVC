import type { AccountUsage } from "../usageTypes";


const PROVIDER_FAVORITES_KEY = "lopster.proxy.providerFavorites";


function loadProviderFavorites(): string[] {
  try {
    const raw = window.localStorage.getItem(PROVIDER_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}


function saveProviderFavorites(ids: string[]) {
  try {
    window.localStorage.setItem(PROVIDER_FAVORITES_KEY, JSON.stringify(ids));
  } catch {
    /* */
  }
}


type DetailPane = "accounts" | "models";

type MainView = "providers" | "usage" | "settings" | "bridge" | "agent" | "logs";

type ProxyPopupView = "usage" | "settings";

type ProxyCtxMenu = { x: number; y: number; view: ProxyPopupView } | null;


type RoutingState = {
  status?: string;
  blockedUntil?: number | null;
  lastError?: string | null;
  available?: boolean;
};


type ProxyAccount = {
  id: string;
  providerId: string;
  authType: string;
  name: string;
  email?: string | null;
  planType?: string | null;
  workspaceId?: string | null;
  projectId?: string | null;
  enabled: boolean;
  hasCredentials: boolean;
  apiKeyMasked?: string;
  baseUrl?: string;
  usage?: AccountUsage | null;
  usageError?: string | null;
  usageUpdatedAt?: number | null;
  routing?: RoutingState | null;
  priority?: number | null;
  createdAt?: number | null;
};


type ProxyKey = {
  id: string;
  label: string;
  key: string;
  masked: string;
  enabled: boolean;
};


type NgrokConfig = {
  enabled: boolean;
  authtoken: string;
  authtokenMasked?: string;
  hasAuthtoken?: boolean;
  domain: string;
  region: string;
};


type NgrokStatus = {
  enabled?: boolean;
  running?: boolean;
  url?: string | null;
  publicBaseUrl?: string | null;
  error?: string | null;
  domain?: string;
  region?: string;
  hasAuthtoken?: boolean;
};


type ProxyConfig = {
  host: string;
  port: number;
  baseUrl: string;
  keys: ProxyKey[];
  accounts: ProxyAccount[];
  customProviders?: Array<{
    id: string;
    name: string;
    baseUrl: string;
    modelTag?: string;
    description?: string;
    createdAt?: number | null;
  }>;
  ngrok?: NgrokConfig;
};
export { PROVIDER_FAVORITES_KEY, loadProviderFavorites, saveProviderFavorites };
export type { DetailPane, MainView, ProxyPopupView, ProxyCtxMenu, RoutingState, ProxyAccount, ProxyKey, NgrokConfig, NgrokStatus, ProxyConfig };
