import { useCallback, useEffect, useRef, useState } from "react";
import type { AccountUsage } from "./usageTypes";
import { digitMagnitude } from "./usageFormatters";

/** Mirrors the `proxyGetConfig().config` payload (see src/types/global.d.ts). */
export type ProxyKeyLimits = {
  dailyRequests: number;
  dailyTokens: number;
  allowedModels: string[];
};

export type ProxyKey = {
  id: string;
  label: string;
  key: string;
  masked: string;
  enabled: boolean;
  createdAt?: number;
  limits?: Partial<ProxyKeyLimits>;
};

export type ProxyAccount = {
  id: string;
  providerId: string;
  name: string;
  email?: string | null;
  enabled: boolean;
  planType?: string | null;
  usage?: AccountUsage | null;
  usageError?: string | null;
  usageUpdatedAt?: number | null;
};

export type ProxyCustomProvider = {
  id: string;
  name: string;
  baseUrl: string;
  modelTag?: string;
  enabled?: boolean;
  hasApiKey?: boolean;
};

export type ProxySettingsConfig = {
  host: string;
  port: number;
  baseUrl: string;
  keys: ProxyKey[];
  accounts: ProxyAccount[];
  customProviders?: ProxyCustomProvider[];
  connections?: Array<{ id: string; name: string; providerId: string; enabled: boolean; baseUrl: string }>;
  autoStart?: boolean;
  ngrok?: { enabled?: boolean; authtoken?: string; domain?: string; region?: string; hasAuthtoken?: boolean };
};

export type ProxyStatusInfo = {
  running?: boolean;
  external?: boolean;
  baseUrl?: string;
  keyCount?: number;
  ngrok?: { running?: boolean; publicBaseUrl?: string; url?: string; error?: string | null };
};

export type ProxyLogRow = { ts: number; level: string; msg: string; model?: string };

export type KeyUsageRow = {
  id: string;
  requests: string;
  totalTokens: string;
  promptTokens: string;
  completionTokens: string;
  errorRequests: string;
  day: string;
};

export type ProviderMetaRow = { id: string; name?: string; custom?: boolean; isCustom?: boolean };

export type TrafficRecentRow = { id: number; model?: string; provider?: string; ms?: number; ok?: boolean; at?: number };
export type TrafficOpenRow = { id: number; model?: string; provider?: string; mode?: string; startedAt?: number };

export type TrafficSnapshot = {
  ok: boolean;
  ageMs?: number | null;
  traffic?: {
    running?: boolean;
    ok?: number;
    err?: number;
    open?: TrafficOpenRow[];
    recent?: TrafficRecentRow[];
    starts?: number[];
  };
};

const TRAFFIC_POLL_MS = 5000;
const KEY_USAGE_POLL_MS = 10000;
const LOG_TAIL = 200;

/** Shared log sink of the workspace — settings and the workspace show the same lines. */
export type LogFeed = {
  subscribe: (fn: (row: ProxyLogRow) => void) => () => void;
  tail: () => ProxyLogRow[];
  clear: () => void;
};

function sameDayLabel(ts: number): string {
  const d = new Date(ts);
  return `created ${d.toLocaleDateString([], { month: "short", day: "numeric" })}`;
}

export function formatKeyCreated(ts?: number): string {
  return ts ? sameDayLabel(ts) : "—";
}

export function normalizeLimits(raw?: Partial<ProxyKeyLimits> | null): ProxyKeyLimits {
  const num = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));
  return {
    dailyRequests: num(raw?.dailyRequests),
    dailyTokens: num(raw?.dailyTokens),
    allowedModels: Array.isArray(raw?.allowedModels)
      ? raw!.allowedModels!.map((m) => String(m || "").trim()).filter(Boolean)
      : [],
  };
}

/** `70%` of a limit, or null when the limit is 0 (unlimited). */
export function limitPct(used: string | number | undefined, limit: number): number | null {
  if (!limit) return null;
  const value = digitMagnitude(used);
  return Math.max(0, Math.min(100, Math.round((value / limit) * 100)));
}

function idleTraffic(): TrafficSnapshot {
  return { ok: false, ageMs: null, traffic: { running: false, ok: 0, err: 0, recent: [], starts: [] } };
}

/**
 * Data owner for the proxy settings screens: config, status, per-key daily
 * counters, live traffic and the shared log feed. One refresh() reloads
 * everything; the two polls stay cheap (a file stat and a small IPC call).
 */
export function useProxySettingsData() {
  const [config, setConfig] = useState<ProxySettingsConfig | null>(null);
  const [status, setStatus] = useState<ProxyStatusInfo | null>(null);
  const [keyUsage, setKeyUsage] = useState<KeyUsageRow[]>([]);
  const [traffic, setTraffic] = useState<TrafficSnapshot>(idleTraffic);
  const [providers, setProviders] = useState<ProviderMetaRow[]>([]);
  const [logs, setLogs] = useState<ProxyLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const logSubscribers = useRef(new Set<(row: ProxyLogRow) => void>());

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    []
  );

  const clearLogs = useCallback(() => setLogs([]), []);

  const subscribeLogs = useCallback((fn: (row: ProxyLogRow) => void) => {
    logSubscribers.current.add(fn);
    return () => {
      logSubscribers.current.delete(fn);
    };
  }, []);

  const pushLogs = useCallback((incoming: ProxyLogRow[]) => {
    if (!incoming.length) return;
    for (const row of incoming) {
      for (const fn of logSubscribers.current) {
        try {
          fn(row);
        } catch {
          /* a broken subscriber must not swallow the feed */
        }
      }
    }
    setLogs((prev) =>
      prev.length + incoming.length <= LOG_TAIL ? [...prev, ...incoming] : [...incoming, ...prev].slice(-LOG_TAIL)
    );
  }, []);

  const loadKeyUsage = useCallback(async () => {
    try {
      const res = await window.lopster?.proxyKeyUsage?.();
      if (!mountedRef.current) return;
      if (res?.ok && res.keys) setKeyUsage(res.keys as KeyUsageRow[]);
    } catch {
      /* meters simply stay on their previous value */
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const cfg = await window.lopster?.proxyGetConfig?.();
      if (!mountedRef.current) return;
      if (cfg?.ok && cfg.config) setConfig(cfg.config as ProxySettingsConfig);
      const st = await window.lopster?.proxyStatus?.();
      if (!mountedRef.current) return;
      if (st?.ok) {
        setStatus((st.status as ProxyStatusInfo) || null);
        if (Array.isArray(st.logs)) setLogs((st.logs as ProxyLogRow[]).slice(-LOG_TAIL));
      }
      const pr = await window.lopster?.proxyListProviders?.();
      if (!mountedRef.current) return;
      if (pr?.ok && pr.providers) setProviders(pr.providers as ProviderMetaRow[]);
      await loadKeyUsage();
      setError(null);
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [loadKeyUsage]);

  useEffect(() => {
    void refresh();
    const offs = [
      window.lopster?.onProxyLog?.((payload: any) => {
        const incoming: ProxyLogRow[] = Array.isArray(payload?.batch)
          ? payload.batch
          : payload && "entry" in payload
            ? [payload.entry]
            : [payload];
        pushLogs(incoming.filter(Boolean));
      }),
      window.lopster?.onProxyConfig?.((payload: any) => {
        if (payload?.config) setConfig(payload.config as ProxySettingsConfig);
      }),
    ].filter(Boolean) as Array<() => void>;
    return () => {
      for (const off of offs) off();
    };
  }, [pushLogs, refresh]);

  // Live traffic + per-key meters: both polls are tiny and stop with the view.
  useEffect(() => {
    let cancelled = false;
    const tickTraffic = async () => {
      try {
        const res = (await window.lopster?.proxyTraffic?.()) as TrafficSnapshot | undefined;
        if (!cancelled && res) setTraffic(res);
      } catch {
        /* keep the previous frame */
      }
    };
    void tickTraffic();
    const t1 = window.setInterval(() => void tickTraffic(), TRAFFIC_POLL_MS);
    const t2 = window.setInterval(() => void loadKeyUsage(), KEY_USAGE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(t1);
      window.clearInterval(t2);
    };
  }, [loadKeyUsage]);

  const feed: LogFeed = {
    subscribe: subscribeLogs,
    tail: () => logs,
    clear: clearLogs,
  };

  return {
    config,
    status,
    keyUsage,
    traffic,
    providers,
    logs,
    feed,
    loading,
    error,
    refresh,
    loadKeyUsage,
    setConfig,
    setError,
  };
}

export type ProxySettingsData = ReturnType<typeof useProxySettingsData>;
