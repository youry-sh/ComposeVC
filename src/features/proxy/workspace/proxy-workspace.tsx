import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Play,
  Square,
  Plus,
  Trash2,
  RefreshCw,
  ExternalLink,
  Loader2,
  ChevronLeft,
  Star,
  Search,
  Unlock,
  X,
} from "lucide-react";
import type { Translation } from "../../../app/i18n";
import ChatMonoScroll from "../../chat/ui/ChatMonoScroll";
import { ProviderIcon } from "../ProviderIcon";
import { BalanceCell, QuotaCell } from "../AccountUsageCells";
import ProxyUsagePanels, { type ProxyUsageStats } from "../UsagePanels";
import ProxySettingsPanels, { ProxyAgentPanel, ProxyLogsPanel } from "../ProxySettingsPanels";
import "../vibeSettings.css";
import {
  formatBigCount,
  formatReset,
  formatUsageTime,
  pickUsageQuota,
  pickWeeklyQuota,
} from "../usageFormatters";
import { loadProviderFavorites, saveProviderFavorites } from "./provider-favorites-key";
import { pxSeg, pxBtn, pxInput, pxQuiet, pxGhost, pxSolid } from "./provider-meta";
import type { ProxyPopupView, DetailPane, MainView, ProxyCtxMenu, ProxyConfig, NgrokStatus, NgrokConfig } from "./provider-favorites-key";
import type { LogEntry, ProviderMeta, OauthUi, ModelRow } from "./provider-meta";


const ProxyWorkspace: React.FC<{
  labels?: Translation;
  popupView?: ProxyPopupView | null;
}> = ({ labels, popupView }) => {
  const L = labels;
  const isPopup = popupView === "usage" || popupView === "settings";
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [detailPane, setDetailPane] = useState<DetailPane>("accounts");
  const [mainView, setMainView] = useState<MainView>(popupView || "usage");
  const [ctxMenu, setCtxMenu] = useState<ProxyCtxMenu>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtxMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctxMenu]);

  const [config, setConfig] = useState<ProxyConfig | null>(null);
  const [running, setRunning] = useState(false);
  const [statusBase, setStatusBase] = useState("");
  const [port, setPort] = useState(8787);
  const [host, setHost] = useState("127.0.0.1");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const clearLogs = useCallback(() => setLogs([]), []);
  const [providers, setProviders] = useState<ProviderMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [oauth, setOauth] = useState<OauthUi>(null);
  const [usageStats, setUsageStats] = useState<ProxyUsageStats | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [routingStatuses, setRoutingStatuses] = useState<Record<string, any>>({});

  // ngrok public tunnel (persisted in proxy store)
  const [ngrokEnabled, setNgrokEnabled] = useState(false);
  const [ngrokToken, setNgrokToken] = useState("");
  const [ngrokDomain, setNgrokDomain] = useState("");
  const [ngrokRegion, setNgrokRegion] = useState("");
  const [ngrokStatus, setNgrokStatus] = useState<NgrokStatus | null>(null);
  const [ngrokSaving, setNgrokSaving] = useState(false);

  const [apiKey, setApiKey] = useState("");
  const [apiBase, setApiBase] = useState("");
  const [showApiForm, setShowApiForm] = useState(false);
  const [grokTxtInput, setGrokTxtInput] = useState("");
  const [codexTxtInput, setCodexTxtInput] = useState("");
  const [claudeCodePaste, setClaudeCodePaste] = useState("");
  const [claudeJsonInput, setClaudeJsonInput] = useState("");
  const [claudeTokenInput, setClaudeTokenInput] = useState("");
  const [kiroTokenInput, setKiroTokenInput] = useState("");
  const [oauthTokenInput, setOauthTokenInput] = useState("");

  const [models, setModels] = useState<ModelRow[]>([]);
  const [modelsSource, setModelsSource] = useState<string>("");
  const [modelsWarning, setModelsWarning] = useState<string | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [modelsAccountId, setModelsAccountId] = useState<string>("");
  const [newModelId, setNewModelId] = useState("");

  // Add custom OpenAI-compatible provider (name + endpoint + models)
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customEndpoint, setCustomEndpoint] = useState("");
  const [customModelsText, setCustomModelsText] = useState("");

  // Reveal/hide proxy client keys in Settings
  const [showKeys, setShowKeys] = useState(false);

  const [providerQuery, setProviderQuery] = useState("");
  const [providerFavorites, setProviderFavorites] = useState<string[]>(() =>
    typeof window !== "undefined" ? loadProviderFavorites() : []
  );

  const applyNgrokFromConfig = (cfg: ProxyConfig | null | undefined, status?: any) => {
    const n = cfg?.ngrok;
    if (n) {
      setNgrokEnabled(Boolean(n.enabled));
      setNgrokToken(n.authtoken || "");
      setNgrokDomain(n.domain || "");
      setNgrokRegion(n.region || "");
    }
    if (status?.ngrok) {
      setNgrokStatus(status.ngrok as NgrokStatus);
    }
  };

  const loadUsageStats = useCallback(async () => {
    setUsageLoading(true);
    try {
      const res = await window.lopster?.proxyGetUsageStats?.();
      if (res?.ok && res.usage) setUsageStats(res.usage as ProxyUsageStats);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUsageLoading(false);
    }
  }, []);

  const resetUsageStats = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.lopster?.proxyResetUsageStats?.();
      if (res?.ok) setUsageStats((res.usage as ProxyUsageStats) || null);
      else if (res?.error) setError(res.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const refresh = useCallback(async () => {
    try {
      const res = await window.lopster?.proxyGetConfig?.();
      if (res?.ok && res.config) {
        setConfig(res.config as ProxyConfig);
        setPort(res.config.port);
        setHost(res.config.host);
        setRunning(Boolean(res.status?.running));
        setStatusBase(res.status?.baseUrl || res.config.baseUrl);
        applyNgrokFromConfig(res.config as ProxyConfig, res.status);
      }
      const st = await window.lopster?.proxyStatus?.();
      if (st?.ok) {
        setRunning(Boolean(st.status?.running));
        if (st.status?.baseUrl) setStatusBase(st.status.baseUrl);
        if (st.status?.ngrok) setNgrokStatus(st.status.ngrok as NgrokStatus);
        if (st.logs) setLogs(st.logs as LogEntry[]);
      }
      const pr = await window.lopster?.proxyListProviders?.();
      if (pr?.ok && pr.providers) setProviders(pr.providers as ProviderMeta[]);
      const rs = await window.lopster?.proxyRoutingStatus?.();
      if (rs?.ok && rs.statuses) setRoutingStatuses(rs.statuses as Record<string, any>);
      void loadUsageStats();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [loadUsageStats]);

  const applyModelsResult = (res: {
    ok?: boolean;
    models?: ModelRow[];
    source?: string;
    warning?: string;
    error?: string;
  }) => {
    if (res?.ok) {
      setModels((res.models || []) as ModelRow[]);
      setModelsSource(res.source || "");
      setModelsWarning(res.warning || null);
    } else {
      setModelsWarning(res?.error || "Failed to load models");
    }
  };

  const loadModels = useCallback(async (providerId: string, accountId?: string) => {
    setModelsLoading(true);
    setModelsWarning(null);
    try {
      const res = await window.lopster?.proxyListModels?.({
        providerId,
        accountId: accountId || null,
        chatOnly: true,
        refreshLive: true,
      });
      applyModelsResult(res || {});
      if (!res?.ok) setModels([]);
    } catch (e) {
      setModels([]);
      setModelsWarning(e instanceof Error ? e.message : String(e));
    } finally {
      setModelsLoading(false);
    }
  }, []);

  const addModelManual = async () => {
    if (!selectedProviderId || !newModelId.trim()) return;
    setBusy(true);
    setError(null);
    try {
      // Allow multi-add: newline / comma / semicolon separated
      const ids = newModelId
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!ids.length) return;
      let last: any = null;
      const errors: string[] = [];
      for (const id of ids) {
        const res = await window.lopster?.proxyAddModel?.({
          providerId: selectedProviderId,
          id,
        });
        if (!res?.ok) errors.push(`${id}: ${res?.error || "add failed"}`);
        else last = res;
      }
      if (last) applyModelsResult(last);
      else if (errors.length) throw new Error(errors[0]);
      // Reload list so multi-add all show up
      if (ids.length > 1) {
        void loadModels(selectedProviderId, modelsAccountId || undefined);
      }
      setNewModelId("");
      if (errors.length && last) setError(`Some models failed: ${errors.join("; ")}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importSingleModel = async (id: string) => {
    if (!selectedProviderId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await window.lopster?.proxyAddModel?.({
        providerId: selectedProviderId,
        id,
      });
      if (res?.ok) {
        applyModelsResult(res);
        setError(`Added ${id} to provider settings`);
      } else if (res?.error) {
        setError(res.error);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const closeCustomModal = () => {
    setShowCustomForm(false);
    setCustomName("");
    setCustomEndpoint("");
    setCustomModelsText("");
  };

  const addCustomProvider = async () => {
    const name = customName.trim();
    const endpoint = customEndpoint.trim();
    if (!name || !endpoint) {
      setError("Name and endpoint are required");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await window.lopster?.proxyAddCustomProvider?.({
        name,
        baseUrl: endpoint,
        models: customModelsText,
      });
      if (!res?.ok) throw new Error(res?.error || "failed to add custom provider");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (res.providers) setProviders(res.providers as ProviderMeta[]);
      else {
        const pr = await window.lopster?.proxyListProviders?.();
        if (pr?.ok && pr.providers) setProviders(pr.providers as ProviderMeta[]);
      }
      closeCustomModal();
      if (res.providerId) openProvider(res.providerId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const deleteCustomProvider = async (providerId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.lopster?.proxyDeleteCustomProvider?.(providerId);
      if (!res?.ok) throw new Error(res?.error || "delete failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (res.providers) setProviders(res.providers as ProviderMeta[]);
      else {
        const pr = await window.lopster?.proxyListProviders?.();
        if (pr?.ok && pr.providers) setProviders(pr.providers as ProviderMeta[]);
      }
      if (selectedProviderId === providerId) setSelectedProviderId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const removeModelManual = async (id: string) => {
    if (!selectedProviderId) return;
    const res = await window.lopster?.proxyRemoveModel?.({
      providerId: selectedProviderId,
      id,
    });
    if (res?.ok) applyModelsResult(res);
    else if (res?.error) setError(res.error);
  };

  useEffect(() => {
    void refresh();
    const offs = [
      window.lopster?.onProxyLog?.((payload: any) => {
        // Preload hands us either a single {entry} or a batched {batch: LogEntry[]}.
        const incoming: LogEntry[] = Array.isArray(payload?.batch)
          ? payload.batch
          : payload && "entry" in payload
            ? [payload.entry]
            : [payload];
        if (!incoming.length) return;
        setLogs((prev) => {
          const next = prev.length + incoming.length <= 200
            ? [...prev, ...incoming]
            : [...incoming, ...prev].slice(-200);
          return next;
        });
      }),
      window.lopster?.onProxyOauth?.((payload: any) => {
        if (payload?.status === "done") {
          setOauth(null);
          if (payload.config) setConfig(payload.config as ProxyConfig);
          else void refresh();
          if (payload.warning) setError(payload.warning);
        } else if (payload?.status === "error") {
          setOauth((o) =>
            o && o.sessionId === payload.sessionId
              ? { ...o, status: "error", error: payload.error }
              : o
          );
          setError(payload.error || "OAuth failed");
        }
      }),
      window.lopster?.onProxyConfig?.((payload: any) => {
        if (payload?.config) setConfig(payload.config as ProxyConfig);
      }),
      window.lopster?.onProxyUsage?.((payload: any) => {
        if (payload && typeof payload === "object") {
          setUsageStats(payload as ProxyUsageStats);
        }
      }),
    ];
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void window.lopster?.proxyRefreshUsage?.(null).then((r) => {
          if (r?.ok && r.config) setConfig(r.config as ProxyConfig);
        });
        // Soft-poll usage so numbers stay fresh even if a live event was missed
        void window.lopster?.proxyGetUsageStats?.().then((r) => {
          if (r?.ok && r.usage) setUsageStats(r.usage as ProxyUsageStats);
        });
        void window.lopster?.proxyRoutingStatus?.().then((r) => {
          if (r?.ok && r.statuses) setRoutingStatuses(r.statuses as Record<string, any>);
        });
      }
    }, 5 * 60 * 1000);
    return () => {
      offs.forEach((off) => off?.());
      window.clearInterval(t);
    };
  }, [refresh]);

  useEffect(() => {
    if (!oauth?.sessionId || oauth.status === "done" || oauth.status === "error") return;
    const t = window.setInterval(async () => {
      const st = await window.lopster?.proxyOauthStatus?.(oauth.sessionId);
      if (!st?.ok) return;
      setOauth((o) =>
        o
          ? {
              ...o,
              status: st.status || o.status,
              userCode: st.userCode ?? o.userCode,
              verificationUri: st.verificationUri || o.verificationUri,
              error: st.error,
            }
          : o
      );
      if (st.status === "done") {
        setOauth(null);
        void refresh();
      }
    }, 1200);
    return () => window.clearInterval(t);
  }, [oauth?.sessionId, oauth?.status, refresh]);

  // Load models when opening provider detail / models pane
  useEffect(() => {
    if (selectedProviderId && detailPane === "models") {
      void loadModels(selectedProviderId, modelsAccountId || undefined);
    }
  }, [selectedProviderId, detailPane, modelsAccountId, loadModels]);

  useEffect(() => {
    if (selectedProviderId && modelsAccountId && detailPane !== "models") {
      void loadModels(selectedProviderId, modelsAccountId);
    }
  }, [selectedProviderId, modelsAccountId, detailPane, loadModels]);

  const providerAccounts = useMemo(() => {
    if (!selectedProviderId) return [];
    return (config?.accounts || []).filter((a) => a.providerId === selectedProviderId);
  }, [config?.accounts, selectedProviderId]);

  const selectedProvider = providers.find((p) => p.id === selectedProviderId) || null;

  const toggleProviderFavorite = useCallback((providerId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    setProviderFavorites((prev) => {
      const next = prev.includes(providerId)
        ? prev.filter((id) => id !== providerId)
        : [...prev, providerId];
      saveProviderFavorites(next);
      return next;
    });
  }, []);

  /** Favorites first (stable order of starring), then the rest A–Z; search filters both. */
  const displayProviders = useMemo(() => {
    const q = providerQuery.trim().toLowerCase();
    const favSet = new Set(providerFavorites);
    const filtered = providers.filter((p) => {
      if (!q) return true;
      return (
        p.id.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.wireFormat || "").toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q) ||
        (p.defaultBaseUrl || "").toLowerCase().includes(q) ||
        (p.modelTag || "").toLowerCase().includes(q) ||
        (p.alias || "").toLowerCase().includes(q)
      );
    });
    const favOrder = new Map(providerFavorites.map((id, i) => [id, i]));
    const starred = filtered
      .filter((p) => favSet.has(p.id))
      .sort((a, b) => (favOrder.get(a.id) ?? 0) - (favOrder.get(b.id) ?? 0));
    const rest = filtered
      .filter((p) => !favSet.has(p.id))
      .sort((a, b) => a.name.localeCompare(b.name));
    return [...starred, ...rest];
  }, [providers, providerFavorites, providerQuery]);

  const isCustomProvider = useCallback(
    (p: ProviderMeta) => Boolean(p.custom || p.isCustom),
    []
  );

  const customProvidersList = useMemo(
    () => displayProviders.filter((p) => isCustomProvider(p)),
    [displayProviders, isCustomProvider]
  );

  // API and Auth are capabilities, so a built-in provider may appear in both
  // tables when it supports both API keys and OAuth.
  const authProviders = useMemo(
    () => displayProviders.filter((p) => !isCustomProvider(p) && p.supportsOauth),
    [displayProviders, isCustomProvider]
  );
  const apiProviders = useMemo(
    () => displayProviders.filter((p) => !isCustomProvider(p) && p.supportsApiKey !== false),
    [displayProviders, isCustomProvider]
  );

  const renderProviderTable = (
    title: string,
    list: ProviderMeta[],
    custom: boolean,
    emptyText: string
  ) => (
    <section className="vb-card">
      <header className="vb-card-head">
        <div className="vb-card-titles">
          <span className="vb-card-title">{title}</span>
        </div>
        <div className="vb-card-tools">
          <span className="vb-chip">{list.length}</span>
        </div>
      </header>
      <ChatMonoScroll className="vb-table-scroll">
        <table className="vb-table is-fixed">
          <colgroup>
            <col style={{ width: "36%" }} />
            <col style={{ width: 72 }} />
            <col />
            <col style={{ width: 48 }} />
            <col style={{ width: 36 }} />
          </colgroup>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Format</th>
              <th>Endpoint</th>
              <th className="is-right">Keys</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const n = (config?.accounts || []).filter((a) => a.providerId === p.id).length;
              const fav = providerFavorites.includes(p.id);
              return (
                <tr
                  key={p.id}
                  className="is-clickable group"
                  onClick={() => openProvider(p.id)}
                >
                  <td>
                    <div className="flex items-center gap-2 min-w-0">
                      <ProviderIcon id={p.id} name={p.name} size={18} custom={custom} />
                      <span className="vb-table-name" title={p.name}>{p.name}</span>
                    </div>
                  </td>
                  <td>
                    <span className="vb-table-mono" title={p.modelTag || p.wireFormat || ""}>
                      {p.modelTag || p.wireFormat || "—"}
                    </span>
                  </td>
                  <td>
                    <div className="vb-table-mono" title={p.defaultBaseUrl}>
                      {p.defaultBaseUrl.replace(/^https?:\/\//, "")}
                    </div>
                  </td>
                  <td className="is-right">
                    <span className={`vb-chip ${n > 0 ? "is-on" : "is-off"}`}>{n}</span>
                  </td>
                  <td className="is-right" style={{ paddingRight: 8 }}>
                    <button
                      type="button"
                      onClick={(e) => toggleProviderFavorite(p.id, e)}
                      className="vb-btn is-ghost is-icon is-sm"
                      title={fav ? "Unpin from top" : "Pin to top"}
                      aria-label={fav ? "Unpin provider" : "Pin provider"}
                      aria-pressed={fav}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          fav ? "fill-ink-900 text-ink-900" : "text-ink-500 group-hover:text-ink-800"
                        }`}
                      />
                    </button>
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && (
              <tr>
                <td colSpan={5} style={{ padding: 14, whiteSpace: "normal" }}>
                  <div className="vb-empty">{emptyText}</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </ChatMonoScroll>
    </section>
  );

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.taggedId || "").toLowerCase().includes(q) ||
        (m.name || "").toLowerCase().includes(q) ||
        (m.kind || "").toLowerCase().includes(q) ||
        (m.owned_by || "").toLowerCase().includes(q)
    );
  }, [models, modelQuery]);

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      /* */
    }
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      // Persist local endpoint + ngrok fields before start so tunnel can come up with proxy
      await window.lopster?.proxySaveConfig?.({
        host,
        port,
        ngrok: {
          enabled: ngrokEnabled,
          authtoken: ngrokToken,
          domain: ngrokDomain,
          region: ngrokRegion,
        },
      });
      const res = await window.lopster?.proxyStart?.({ host, port });
      if (!res?.ok) throw new Error(res?.error || "start failed");
      setRunning(true);
      setStatusBase(res.status?.baseUrl || `http://${host}:${port}/v1`);
      if (res.status?.ngrok) setNgrokStatus(res.status.ngrok as NgrokStatus);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      await window.lopster?.proxyStop?.();
      setRunning(false);
      setNgrokStatus((prev) =>
        prev
          ? { ...prev, running: false, url: null, publicBaseUrl: null, error: null }
          : prev
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const saveNgrokSettings = async (patch?: Partial<NgrokConfig>) => {
    setNgrokSaving(true);
    setError(null);
    try {
      const enabled = patch?.enabled != null ? Boolean(patch.enabled) : ngrokEnabled;
      const authtoken = patch?.authtoken != null ? String(patch.authtoken) : ngrokToken;
      const domain = patch?.domain != null ? String(patch.domain) : ngrokDomain;
      const region = patch?.region != null ? String(patch.region) : ngrokRegion;

      setNgrokEnabled(enabled);
      setNgrokToken(authtoken);
      setNgrokDomain(domain);
      setNgrokRegion(region);

      const res = await window.lopster?.proxySaveConfig?.({
        host,
        port,
        ngrok: { enabled, authtoken, domain, region },
      });
      if (!res?.ok) throw new Error(res?.error || "save failed");
      if (res.config) {
        setConfig(res.config as ProxyConfig);
        applyNgrokFromConfig(res.config as ProxyConfig, res.status);
      }
      if (res.status?.ngrok) setNgrokStatus(res.status.ngrok as NgrokStatus);
      if (res.status?.ngrok?.error) {
        setError(`ngrok: ${res.status.ngrok.error}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setNgrokSaving(false);
    }
  };

  const openProvider = (id: string) => {
    setMainView("providers");
    setSelectedProviderId(id);
    setDetailPane("accounts");
    setShowApiForm(false);
    setApiKey("");
    setModelQuery("");
    const meta = providers.find((p) => p.id === id);
    setApiBase(meta?.defaultBaseUrl || "");
    const accs = (config?.accounts || []).filter((a) => a.providerId === id);
    setModelsAccountId(accs[0]?.id || "");
  };

  const startOauth = async (providerId: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyOauthStart?.(providerId);
      if (!res?.ok || !res.sessionId) throw new Error(res?.error || "oauth failed");
      setOauth({
        sessionId: res.sessionId,
        userCode: res.userCode || null,
        verificationUri: res.verificationUri || "https://auth.openai.com/codex/device",
        status: res.status || "waiting_user",
        error: res.error,
        providerId: providerId,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importGrokCli = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportGrokCli?.();
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (selectedProviderId === "grok") {
        void loadModels("grok");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importGrokTxt = async () => {
    const text = grokTxtInput.trim();
    if (!text) {
      setError("Paste a Grok JWT or email:password:JWT TXT line");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportGrokTxt?.({ text });
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      setGrokTxtInput("");
      if (selectedProviderId === "grok") {
        void loadModels("grok");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importGrokTxtFile = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportGrokTxtFile?.();
      if (res?.canceled) return;
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (selectedProviderId === "grok") {
        void loadModels("grok");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importGeminiCli = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportGeminiCli?.();
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (selectedProviderId === "gemini-cli") {
        void loadModels("gemini-cli");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const setGeminiCliProject = async (accountId: string, projectId: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxySetGeminiCliProject?.({
        accountId,
        projectId,
      });
      if (!res?.ok) throw new Error(res?.error || "set project failed");
      if (res.config) setConfig(res.config as ProxyConfig);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const startGeminiCliOauth = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyGeminiCliOauthStart?.();
      if (!res?.ok || !res.sessionId) throw new Error(res?.error || "oauth failed");
      setOauth({
        sessionId: res.sessionId,
        userCode: null,
        verificationUri: res.authorizeUrl || "https://accounts.google.com",
        status: res.status || "waiting_callback",
        error: res.error,
      });
      if (res.authorizeUrl) {
        void window.lopster?.openExternal?.(res.authorizeUrl);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const startClaudeCodeOauth = async () => {
    setError(null);
    setBusy(true);
    setClaudeCodePaste("");
    try {
      const res = await window.lopster?.proxyClaudeCodeOauthStart?.();
      if (!res?.ok || !res.sessionId) throw new Error(res?.error || "oauth failed");
      setOauth({
        sessionId: res.sessionId,
        userCode: null,
        verificationUri: res.authorizeUrl || "https://claude.ai/oauth/authorize",
        status: res.status || "waiting_code",
        needsPasteCode: true,
        providerId: "claude-code",
        authorizeUrl: res.authorizeUrl || null,
        error: res.error,
      });
      if (res.authorizeUrl) {
        void window.lopster?.openExternal?.(res.authorizeUrl);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const completeClaudeCodeOauth = async () => {
    if (!oauth?.sessionId) return;
    const code = claudeCodePaste.trim();
    if (!code) {
      setError("Paste authorization code (code#state) from the browser page");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyClaudeCodeOauthComplete?.({
        sessionId: oauth.sessionId,
        code,
      });
      if (!res?.ok) throw new Error(res?.error || "code exchange failed");
      setOauth((o) => (o ? { ...o, status: res.status || "exchanging" } : o));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importClaudeCodeCli = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportClaudeCodeCli?.();
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (selectedProviderId === "claude-code") {
        void loadModels("claude-code");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const startKiroOauth = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyKiroOauthStart?.({});
      if (!res?.ok || !res.sessionId) throw new Error(res?.error || "Kiro oauth failed");
      setOauth({
        sessionId: res.sessionId,
        userCode: res.userCode || null,
        verificationUri:
          res.verificationUri || res.authorizeUrl || "https://view.awsapps.com/start",
        status: res.status || "waiting_user",
        authorizeUrl: res.authorizeUrl,
        providerId: "kiro",
        error: res.error,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importKiroToken = async () => {
    const text = kiroTokenInput.trim();
    if (!text) {
      setError("Paste a Kiro refresh token");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportKiroToken?.({ refreshToken: text });
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      setKiroTokenInput("");
      if (selectedProviderId === "kiro") void loadModels("kiro");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importKiroCli = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportKiroCli?.();
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (selectedProviderId === "kiro") void loadModels("kiro");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importClaudeCodeJson = async () => {
    const text = claudeJsonInput.trim();
    if (!text) {
      setError('Paste Claude credentials JSON ({ "claudeAiOauth": { ... } })');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportClaudeCodeJson?.(text);
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      setClaudeJsonInput("");
      if (selectedProviderId === "claude-code") {
        void loadModels("claude-code");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const startGrokBrowserOauth = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyGrokOauthStart?.();
      if (!res?.ok || !res.sessionId) throw new Error(res?.error || "oauth failed");
      setOauth({
        sessionId: res.sessionId,
        userCode: null,
        verificationUri: res.authorizeUrl || "https://auth.x.ai",
        status: res.status || "waiting_callback",
        error: res.error,
      });
      if (res.authorizeUrl) {
        void window.lopster?.openExternal?.(res.authorizeUrl);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const startAntigravityOauth = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyAntigravityOauthStart?.();
      if (!res?.ok || !res.sessionId) throw new Error(res?.error || "oauth failed");
      setOauth({
        sessionId: res.sessionId,
        userCode: null,
        verificationUri: res.authorizeUrl || "https://accounts.google.com",
        status: res.status || "waiting_callback",
        error: res.error,
      });
      if (res.authorizeUrl) {
        void window.lopster?.openExternal?.(res.authorizeUrl);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const cancelOauth = async () => {
    if (oauth?.sessionId) await window.lopster?.proxyOauthCancel?.(oauth.sessionId);
    setOauth(null);
  };

  const importOauthToken = async () => {
    if (!selectedProviderId || !oauthTokenInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const parts = oauthTokenInput.trim().split(/\s*::\s*/);
      const res = await window.lopster?.proxyImportOauthToken?.({
        providerId: selectedProviderId,
        accessToken: parts[0],
        refreshToken: parts[1] || "",
        baseUrl: selectedProvider?.defaultBaseUrl || "",
        name: selectedProvider?.name || selectedProviderId,
      });
      if (!res?.ok) throw new Error(res?.error || "failed to import account");
      if (res.config) setConfig(res.config as ProxyConfig);
      setOauthTokenInput("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importCodexTxt = async () => {
    const text = codexTxtInput.trim();
    if (!text) {
      setError("Paste Codex JWT or JWT:refresh lines (email:pass:JWT:refresh also works)");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportOauthTokens?.({
        providerId: "openai",
        text,
      });
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      setCodexTxtInput("");
      if (res.failed && res.failed > 0) {
        setError(
          `Imported ${res.added || 0} new, ${res.updated || 0} updated, ${res.failed || 0} failed` +
            (res.errors?.[0]?.error ? ` — ${res.errors[0].error}` : "")
        );
      }
      if (selectedProviderId === "openai") {
        void loadModels("openai");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importCodexTxtFile = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportOauthTokensFile?.({ providerId: "openai" });
      if (res?.canceled) return;
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      if (res.failed && res.failed > 0) {
        setError(
          `Imported ${res.added || 0} new, ${res.updated || 0} updated, ${res.failed || 0} failed` +
            (res.errors?.[0]?.error ? ` — ${res.errors[0].error}` : "")
        );
      }
      if (selectedProviderId === "openai") {
        void loadModels("openai");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const importClaudeToken = async () => {
    const text = claudeTokenInput.trim();
    if (!text) {
      setError("Paste Claude access:refresh tokens or credentials JSON");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await window.lopster?.proxyImportOauthTokens?.({
        providerId: "claude-code",
        text,
      });
      if (!res?.ok) throw new Error(res?.error || "import failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      setClaudeTokenInput("");
      if (res.failed && res.failed > 0) {
        setError(
          `Imported ${res.added || 0} new, ${res.updated || 0} updated, ${res.failed || 0} failed` +
            (res.errors?.[0]?.error ? ` — ${res.errors[0].error}` : "")
        );
      }
      if (selectedProviderId === "claude-code") {
        void loadModels("claude-code");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openProviderLogin = async () => {
    const url = selectedProvider?.consoleUrl || selectedProvider?.defaultBaseUrl;
    if (url) await window.lopster?.openExternal?.(url);
  };

  const addApiKey = async (confirmDuplicate = false) => {
    if (!selectedProviderId || !apiKey.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const meta = selectedProvider;
      const res = await window.lopster?.proxyAddApiKeyAccount?.({
        providerId: selectedProviderId,
        apiKey: apiKey.trim(),
        baseUrl: apiBase || meta?.defaultBaseUrl || "",
        name: meta?.name || selectedProviderId,
        confirmDuplicate,
      });
      if (res?.duplicateKey && !confirmDuplicate) {
        const providersText = res.duplicateProviders?.length
          ? ` Провайдеры: ${res.duplicateProviders.join(", ")}.`
          : "";
        if (window.confirm(`Такой API-ключ уже добавлен.${providersText} Уверены, что хотите добавить его еще раз?`)) {
          await addApiKey(true);
        }
        return;
      }
      if (!res?.ok) throw new Error(res?.error || "failed");
      if (res.config) setConfig(res.config as ProxyConfig);
      setShowApiForm(false);
      setApiKey("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const deleteAccount = async (id: string) => {
    const res = await window.lopster?.proxyDeleteAccount?.(id);
    if (res?.ok && res.config) setConfig(res.config as ProxyConfig);
  };

  const refreshUsage = async (id?: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.lopster?.proxyRefreshUsage?.(id || null);
      if (res?.ok && res.config) setConfig(res.config as ProxyConfig);
      else if (res?.error) setError(res.error);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Reload accounts table from disk (proxy store) without restarting the app. */
  const reloadAccountsTable = async () => {
    setBusy(true);
    setError(null);
    try {
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** Manual unlock: clear quota / rate-limit routing block (24h auto-wait may be too long). */
  const clearAccountQuota = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await window.lopster?.proxyClearAccountQuota?.(id);
      if (res?.config) setConfig(res.config as ProxyConfig);
      if (!res?.ok) {
        if (res?.error) setError(res.error);
      } else if (res?.stillBlocked) {
        setError(
          `Still blocked: ${res.status?.lastError || res.status?.status || "unknown reason"}`
        );
      }
      const rs = await window.lopster?.proxyRoutingStatus?.();
      if (rs?.ok && rs.statuses) setRoutingStatuses(rs.statuses as Record<string, any>);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const baseUrl = statusBase || config?.baseUrl || `http://${host}:${port}/v1`;
  const publicBaseUrl =
    (ngrokStatus?.running && ngrokStatus?.publicBaseUrl) ||
    ngrokStatus?.publicBaseUrl ||
    "";

  return (
    <div className="vb flex-1 min-w-0 min-h-0">
      <header className="vb-topbar">
        <div className="vb-topbar-left">
          <span className="vb-status" data-tone={running ? "live" : "off"}>
            <i />
            {running ? "online" : "offline"}
          </span>
          <button
            type="button"
            onClick={() => void copyText(baseUrl, "topbar-base")}
            className={`vb-topbar-url ${copied === "topbar-base" ? "is-copied" : ""}`}
            title={`Copy ${baseUrl}`}
          >
            <span>{copied === "topbar-base" ? "Copied URL" : baseUrl.replace(/^https?:\/\//, "")}</span>
            {copied === "topbar-base" ? <Check className="w-3 h-3 flex-shrink-0" /> : null}
          </button>
          {publicBaseUrl ? (
            <button
              type="button"
              onClick={() => void copyText(publicBaseUrl, "topbar-pub")}
              className="vb-topbar-url is-live"
              title={`Copy public endpoint: ${publicBaseUrl}`}
            >
              <span>{copied === "topbar-pub" ? "Copied public" : publicBaseUrl.replace(/^https?:\/\//, "")}</span>
            </button>
          ) : null}
        </div>

        {isPopup ? (
          <nav className="vb-nav" aria-label="Proxy view">
            <span className="vb-nav-item is-active" style={{ cursor: "default" }}>
              <em>{popupView === "settings" ? "03" : "02"}</em>
              {popupView === "settings" ? "Settings" : L?.proxyUsage || "Usage"}
            </span>
          </nav>
        ) : (
          <nav className="vb-nav" aria-label="Proxy sections">
            <button
              type="button"
              onClick={() => {
                setMainView("providers");
                setSelectedProviderId(null);
              }}
              className={`vb-nav-item ${mainView === "providers" ? "is-active" : ""}`}
            >
              <em>01</em>
              {L?.proxyProviders || "Providers"}
            </button>
            <button
              type="button"
              onClick={() => {
                setMainView("usage");
                setSelectedProviderId(null);
                void loadUsageStats();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setCtxMenu({ x: e.clientX, y: e.clientY, view: "usage" });
              }}
              data-dev-ctx="own"
              className={`vb-nav-item ${mainView === "usage" ? "is-active" : ""}`}
            >
              <em>02</em>
              {L?.proxyUsage || "Usage"}
            </button>
            <button
              type="button"
              onClick={() => {
                setMainView("settings");
                setSelectedProviderId(null);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setCtxMenu({ x: e.clientX, y: e.clientY, view: "settings" });
              }}
              data-dev-ctx="own"
              className={`vb-nav-item ${mainView === "settings" ? "is-active" : ""}`}
            >
              <em>03</em>
              Settings
            </button>
            <button
              type="button"
              onClick={() => {
                setMainView("agent");
                setSelectedProviderId(null);
              }}
              className={`vb-nav-item ${mainView === "agent" ? "is-active" : ""}`}
            >
              <em>04</em>
              Agent
            </button>
            <button
              type="button"
              onClick={() => {
                setMainView("logs");
                setSelectedProviderId(null);
              }}
              className={`vb-nav-item ${mainView === "logs" ? "is-active" : ""}`}
            >
              <em>05</em>
              Logs
            </button>
          </nav>
        )}

        <div className="vb-topbar-right">
          <button
            type="button"
            onClick={() => {
              void refresh();
              if (mainView === "usage") void loadUsageStats();
            }}
            className="vb-btn is-icon"
            title={L?.proxyRefresh || "Refresh"}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${usageLoading ? "animate-spin" : ""}`} />
          </button>
          {running ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void stop()}
              className="vb-btn is-danger"
            >
              <Square className="w-3 h-3" />
              {L?.proxyStop || "Stop"}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void start()}
              className="vb-btn is-primary"
            >
              <Play className="w-3 h-3" />
              {L?.proxyStart || "Start"}
            </button>
          )}
        </div>
      </header>

      {(error || oauth) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 12px 0", flexShrink: 0 }}>
          {error && (
            <div className="vb-banner is-error">
              <span style={{ flex: 1 }}>{error}</span>
              <button type="button" className="vb-btn is-ghost is-sm" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}

          {oauth && (
            <div className="vb-banner" style={{ alignItems: "center", flexWrap: "wrap" }}>
              <Loader2 className="w-3.5 h-3.5 text-ink-500 animate-spin flex-shrink-0" style={{ marginTop: 0 }} />
              <div className="min-w-0 flex-1">
                <div style={{ fontSize: 12, fontWeight: 500, color: "var(--ink-950)" }}>
                  {oauth.needsPasteCode || oauth.providerId === "claude-code"
                    ? "Sign in with Claude Code"
                    : oauth.providerId === "kiro"
                      ? "Sign in with Kiro (AWS Builder ID)"
                      : oauth.providerId === "puter"
                        ? "Sign in with Puter"
                        : oauth.userCode
                        ? "Sign in with ChatGPT"
                        : "Sign in with browser"}
                </div>
                <div className="vb-mono-line">
                  {oauth.needsPasteCode || oauth.providerId === "claude-code"
                    ? `Paste code#state below · ${oauth.status}`
                    : oauth.providerId === "kiro"
                      ? `Enter code on AWS page · ${oauth.status}`
                      : oauth.userCode
                        ? `Enter code in browser · ${oauth.status}`
                        : `Complete login in browser · ${oauth.status}`}
                </div>
              </div>
              {(oauth.needsPasteCode || oauth.providerId === "claude-code") && (
                <>
                  <input
                    value={claudeCodePaste}
                    onChange={(e) => setClaudeCodePaste(e.target.value)}
                    placeholder="code#state or full callback URL"
                    className="vb-input"
                    style={{ minWidth: 220, flex: "1 1 220px" }}
                  />
                  <button
                    type="button"
                    disabled={busy || !claudeCodePaste.trim()}
                    onClick={() => void completeClaudeCodeOauth()}
                    className="vb-btn is-primary is-sm"
                  >
                    Submit code
                  </button>
                </>
              )}
              {oauth.userCode ? (
                <button
                  type="button"
                  onClick={() => void copyText(oauth.userCode!, "code")}
                  className={`vb-btn is-sm ${copied === "code" ? "is-ok" : ""}`}
                  style={{ fontFamily: "var(--vb-mono)", letterSpacing: "0.08em" }}
                >
                  {oauth.userCode}
                  <span style={{ opacity: 0.6, fontSize: 10, letterSpacing: 0 }}>
                    {copied === "code" ? "copied" : "copy"}
                  </span>
                </button>
              ) : !(oauth.needsPasteCode || oauth.providerId === "claude-code") ? (
                <span className="vb-mono-line">Waiting for browser…</span>
              ) : null}
              <button
                type="button"
                onClick={() => void window.lopster?.openExternal?.(oauth.verificationUri)}
                className="vb-btn is-sm"
              >
                <ExternalLink className="w-3 h-3" />
                Open
              </button>
              <button
                type="button"
                onClick={() => void cancelOauth()}
                className="vb-btn is-ghost is-sm"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {mainView === "usage" && !selectedProviderId && (
        <ProxyUsagePanels
          stats={usageStats}
          loading={usageLoading}
          running={running}
          busy={busy}
          providers={providers}
          onRefresh={() => void loadUsageStats()}
          onReset={() => void resetUsageStats()}
          onToggleServer={() => void (running ? stop() : start())}
        />
      )}

      {mainView === "providers" && !selectedProviderId && (
        <div className="vb-providers-wrap">
          <div className="vb-providers-bar">
            <div className="vb-search" style={{ flex: "1 1 240px", maxWidth: 360 }}>
              <Search />
              <input
                value={providerQuery}
                onChange={(e) => setProviderQuery(e.target.value)}
                placeholder="Filter providers…"
                className="vb-input"
              />
            </div>

            {providerFavorites.length > 0 && !providerQuery.trim() && (
              <div className="vb-pins">
                {providerFavorites
                  .map((id) => providers.find((p) => p.id === id))
                  .filter(Boolean)
                  .map((p) => (
                    <button
                      key={p!.id}
                      type="button"
                      onClick={() => openProvider(p!.id)}
                      className="vb-pin-chip"
                    >
                      <ProviderIcon id={p!.id} name={p!.name} size={14} custom={Boolean(p!.custom || p!.isCustom)} />
                      {p!.name}
                    </button>
                  ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowCustomForm(true)}
              className="vb-btn is-primary"
              style={{ marginLeft: "auto" }}
              title="Add OpenAI-compatible custom provider"
            >
              <Plus className="w-3.5 h-3.5" />
              Custom
            </button>
          </div>

          <div className="vb-providers-grid">
            {renderProviderTable("01 · API providers", apiProviders, false, "No API providers.")}
            {renderProviderTable("02 · Auth providers", authProviders, false, "No auth providers.")}
            {renderProviderTable(
              "03 · Custom providers",
              customProvidersList,
              true,
              "No custom providers. Use Custom to add one."
            )}
          </div>
        </div>
      )}

      {mainView === "settings" && (
        <ProxySettingsPanels usage={usageStats} onChanged={() => void loadUsageStats()} />
      )}

      {mainView === "agent" && <ProxyAgentPanel />}
      {mainView === "logs" && <ProxyLogsPanel />}

      {mainView === "providers" && selectedProvider && (
        <ChatMonoScroll className="vb-scroll" showScrollToBottom>
          <div className="vb-page">
            <section className="vb-hero">
              <div className="vb-hero-top">
                <button
                  type="button"
                  onClick={() => setSelectedProviderId(null)}
                  className="vb-btn is-sm"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Providers
                </button>
                <ProviderIcon
                  id={selectedProvider.id}
                  name={selectedProvider.name}
                  size={24}
                  custom={Boolean(selectedProvider.custom || selectedProvider.isCustom)}
                />
                <div className="vb-hero-text">
                  <h2 className="vb-hero-title">
                    {selectedProvider.name}
                    {(selectedProvider.custom || selectedProvider.isCustom) ? (
                      <span className="vb-chip is-off" style={{ marginLeft: 8, verticalAlign: "middle" }}>
                        custom
                      </span>
                    ) : null}
                  </h2>
                  <span className="vb-hero-sub">{selectedProvider.defaultBaseUrl}</span>
                </div>
                <div className="vb-hero-actions">
                  {(selectedProvider.custom || selectedProvider.isCustom) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void deleteCustomProvider(selectedProvider.id)}
                      className="vb-btn is-danger is-sm"
                      title="Delete custom provider, its keys and models"
                    >
                      <Trash2 className="w-3 h-3" />
                      Delete
                    </button>
                  )}
                  <div className="vb-nav is-sm">
                    <button
                      type="button"
                      onClick={() => setDetailPane("accounts")}
                      className={`vb-nav-item ${detailPane === "accounts" ? "is-active" : ""}`}
                    >
                      Accounts
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailPane("models")}
                      className={`vb-nav-item ${detailPane === "models" ? "is-active" : ""}`}
                    >
                      Models
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {detailPane === "accounts" && (
              <section className="vb-card">
                <header className="vb-card-head">
                  <div className="vb-card-titles">
                    <span className="vb-card-title">Accounts</span>
                    <span className="vb-card-sub">
                      {providerAccounts.length} account{providerAccounts.length === 1 ? "" : "s"} · automatic failover in add order
                    </span>
                  </div>
                  <div className="vb-card-tools">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void reloadAccountsTable()}
                      className="vb-btn is-sm"
                      title="Reload accounts table from disk"
                    >
                      <RefreshCw className={`w-3 h-3 ${busy ? "animate-spin" : ""}`} />
                      Reload
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void refreshUsage()}
                      className="vb-btn is-sm"
                      title="Refresh quota / limits for all accounts"
                    >
                      <RefreshCw className={`w-3 h-3 ${busy ? "animate-spin" : ""}`} />
                      Limits
                    </button>
                    {selectedProvider.supportsApiKey !== false && (
                      <button
                        type="button"
                        onClick={() => setShowApiForm((v) => !v)}
                        className={`vb-btn is-sm ${showApiForm ? "is-primary" : ""}`}
                      >
                        <Plus className="w-3 h-3" />
                        API key
                      </button>
                    )}
                  </div>
                </header>

                <div className="vb-toolbar">
                  {selectedProvider.id === "openai" && (
                    <>
                      <button
                        type="button"
                        disabled={busy || Boolean(oauth)}
                        onClick={() => void startOauth("openai")}
                        className="vb-btn is-primary is-sm"
                        title="ChatGPT device login — opens auth.openai.com/codex/device"
                      >
                        Sign in with browser
                      </button>
                      <input
                        value={codexTxtInput}
                        onChange={(event) => setCodexTxtInput(event.target.value)}
                        placeholder="Codex JWT / JWT:refresh / auth.json"
                        className="vb-input"
                        style={{ minWidth: 220, flex: "1 1 220px", height: 26 }}
                      />
                      <button
                        type="button"
                        disabled={busy || !codexTxtInput.trim()}
                        onClick={() => void importCodexTxt()}
                        className="vb-btn is-sm"
                      >
                        Import JWT
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void importCodexTxtFile()}
                        className="vb-btn is-sm"
                      >
                        TXT file
                      </button>
                    </>
                  )}
                  {selectedProvider.id === "grok" && (
                    <>
                      <button
                        type="button"
                        disabled={busy || Boolean(oauth)}
                        onClick={() => void startGrokBrowserOauth()}
                        className="vb-btn is-primary is-sm"
                      >
                        Sign in with browser
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void importGrokCli()}
                        className="vb-btn is-sm"
                      >
                        Import Grok CLI
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyText("grok login --device-auth", "grok-device-auth")}
                        className="vb-btn is-sm"
                      >
                        {copied === "grok-device-auth" ? "Copied" : "Copy device login"}
                      </button>
                      <input
                        value={grokTxtInput}
                        onChange={(event) => setGrokTxtInput(event.target.value)}
                        placeholder="email:pass:JWT or JWT or JWT:refresh"
                        className="vb-input"
                        style={{ minWidth: 200, flex: "1 1 200px", height: 26 }}
                      />
                      <button
                        type="button"
                        disabled={busy || !grokTxtInput.trim()}
                        onClick={() => void importGrokTxt()}
                        className="vb-btn is-sm"
                      >
                        Import TXT
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void importGrokTxtFile()}
                        className="vb-btn is-sm"
                      >
                        TXT file
                      </button>
                    </>
                  )}
                  {selectedProvider.id === "antigravity" && (
                    <button
                      type="button"
                      disabled={busy || Boolean(oauth)}
                      onClick={() => void startAntigravityOauth()}
                      className="vb-btn is-primary is-sm"
                    >
                      Sign in with Google
                    </button>
                  )}
                  {selectedProvider.id === "gemini-cli" && (
                    <>
                      <button
                        type="button"
                        disabled={busy || Boolean(oauth)}
                        onClick={() => void startGeminiCliOauth()}
                        className="vb-btn is-primary is-sm"
                      >
                        Sign in with Google
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void importGeminiCli()}
                        className="vb-btn is-sm"
                      >
                        Import Gemini CLI
                      </button>
                    </>
                  )}
                  {selectedProvider.id === "claude-code" && (
                    <>
                      <button
                        type="button"
                        disabled={busy || Boolean(oauth)}
                        onClick={() => void startClaudeCodeOauth()}
                        className="vb-btn is-primary is-sm"
                      >
                        Sign in with Claude
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void importClaudeCodeCli()}
                        className="vb-btn is-sm"
                      >
                        Import Claude CLI
                      </button>
                      <input
                        value={claudeJsonInput}
                        onChange={(event) => setClaudeJsonInput(event.target.value)}
                        placeholder='{"claudeAiOauth":{...}}'
                        className="vb-input"
                        style={{ minWidth: 180, flex: "1 1 180px", height: 26 }}
                      />
                      <button
                        type="button"
                        disabled={busy || !claudeJsonInput.trim()}
                        onClick={() => void importClaudeCodeJson()}
                        className="vb-btn is-sm"
                      >
                        Import JSON
                      </button>
                      <input
                        value={claudeTokenInput}
                        onChange={(event) => setClaudeTokenInput(event.target.value)}
                        placeholder="access:refresh"
                        className="vb-input"
                        style={{ minWidth: 180, flex: "1 1 180px", height: 26 }}
                      />
                      <button
                        type="button"
                        disabled={busy || !claudeTokenInput.trim()}
                        onClick={() => void importClaudeToken()}
                        className="vb-btn is-sm"
                      >
                        Import token
                      </button>
                    </>
                  )}
                  {["github-copilot", "windsurf", "cursor", "codebuddy", "codebuddy-cn", "qoder", "qauth", "puter"].includes(
                    selectedProvider.id
                  ) && (
                    <button
                      type="button"
                      disabled={busy || Boolean(oauth)}
                      onClick={() => void startOauth(selectedProvider.id)}
                      className="vb-btn is-primary is-sm"
                    >
                      Sign in with browser
                    </button>
                  )}
                  {selectedProvider.id === "puter" && (
                    <>
                      <input
                        value={oauthTokenInput}
                        onChange={(event) => setOauthTokenInput(event.target.value)}
                        placeholder="API token from puter.com/dashboard#account"
                        className="vb-input"
                        style={{ minWidth: 200, flex: "1 1 200px", height: 26 }}
                      />
                      <button
                        type="button"
                        disabled={busy || !oauthTokenInput.trim()}
                        onClick={() => void importOauthToken()}
                        className="vb-btn is-sm"
                      >
                        Import token
                      </button>
                    </>
                  )}
                  {selectedProvider.id === "kiro" && (
                    <>
                      <button
                        type="button"
                        disabled={busy || Boolean(oauth)}
                        onClick={() => void startKiroOauth()}
                        className="vb-btn is-primary is-sm"
                      >
                        Sign in with Builder ID
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void importKiroCli()}
                        className="vb-btn is-sm"
                      >
                        Import local
                      </button>
                      <input
                        value={kiroTokenInput}
                        onChange={(event) => setKiroTokenInput(event.target.value)}
                        placeholder="paste Kiro refresh token"
                        className="vb-input"
                        style={{ minWidth: 180, flex: "1 1 180px", height: 26 }}
                      />
                      <button
                        type="button"
                        disabled={busy || !kiroTokenInput.trim()}
                        onClick={() => void importKiroToken()}
                        className="vb-btn is-sm"
                      >
                        Import token
                      </button>
                    </>
                  )}
                </div>

                {showApiForm && (
                  <div className="vb-toolbar">
                    <input
                      type="password"
                      placeholder="sk-… or project key"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      className="vb-input"
                      style={{ flex: "1 1 200px", height: 26 }}
                    />
                    <input
                      placeholder="Base URL (optional)"
                      value={apiBase}
                      onChange={(e) => setApiBase(e.target.value)}
                      className="vb-input"
                      style={{ width: 240, height: 26 }}
                    />
                    <button
                      type="button"
                      disabled={busy || !apiKey}
                      onClick={() => void addApiKey()}
                      className="vb-btn is-primary is-sm"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowApiForm(false)}
                      className="vb-btn is-ghost is-sm"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                <div className="vb-table-wrap">
                  <table className="vb-table" style={{ minWidth: 720 }}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Account</th>
                        <th>Type</th>
                        <th>Route</th>
                        <th>Plan</th>
                        <th>Usage</th>
                        <th>Weekly</th>
                        <th>Updated</th>
                        <th className="is-right" style={{ width: 92 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {providerAccounts.length === 0 && (
                        <tr>
                          <td colSpan={9} style={{ padding: 14 }}>
                            <div className="vb-empty">
                              No accounts yet — sign in or add an API key above.
                            </div>
                          </td>
                        </tr>
                      )}
                      {[...providerAccounts]
                        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
                        .map((a, idx) => {
                          const rt = routingStatuses[a.id] || a.routing;
                          const avail = rt?.available !== false && rt?.status !== "rate_limited" && rt?.status !== "quota";
                          const routeLabel = !rt
                            ? "ready"
                            : rt.available === false || rt.status === "rate_limited" || rt.status === "quota"
                              ? rt.status || "blocked"
                              : "ready";
                          const until =
                            rt?.blockedUntil && rt.blockedUntil > Date.now()
                              ? formatReset(new Date(rt.blockedUntil).toISOString())
                              : null;
                          const canUnlock =
                            Boolean(rt) &&
                            (rt?.status === "quota" ||
                              rt?.status === "rate_limited" ||
                              rt?.available === false ||
                              (typeof rt?.blockedUntil === "number" && rt.blockedUntil > Date.now()));
                          return (
                            <tr key={a.id}>
                              <td style={{ color: "var(--ink-500)" }}>{idx + 1}</td>
                              <td>
                                <div className="vb-table-name" style={{ maxWidth: 200 }}>
                                  {a.email || a.name}
                                </div>
                                {a.apiKeyMasked ? (
                                  <div className="vb-mono-line">{a.apiKeyMasked}</div>
                                ) : null}
                                {selectedProviderId === "gemini-cli" ? (
                                  <div className="mt-1 flex items-center gap-1 max-w-[14rem]">
                                    <span className="vb-label">proj</span>
                                    <input
                                      type="text"
                                      defaultValue={a.projectId || a.workspaceId || ""}
                                      placeholder="GCP project id"
                                      className="vb-input"
                                      style={{ height: 22, fontSize: 10 }}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          const v = (e.target as HTMLInputElement).value.trim();
                                          if (v) void setGeminiCliProject(a.id, v);
                                        }
                                      }}
                                      onBlur={(e) => {
                                        const v = e.target.value.trim();
                                        const cur = a.projectId || a.workspaceId || "";
                                        if (v && v !== cur) void setGeminiCliProject(a.id, v);
                                      }}
                                    />
                                  </div>
                                ) : null}
                                {a.usageError ? (
                                  <div className="text-[10px] text-status-err mt-0.5 max-w-[14rem] truncate" title={a.usageError}>
                                    {a.usageError}
                                  </div>
                                ) : null}
                              </td>
                              <td>
                                <span className="vb-chip">{a.authType}</span>
                              </td>
                              <td>
                                <span className={`vb-chip ${avail ? "is-on" : "is-warn"}`}>
                                  {routeLabel}
                                </span>
                                {until ? <div className="vb-mono-line">until {until}</div> : null}
                                {rt?.lastError && !avail ? (
                                  <div className="vb-mono-line" style={{ maxWidth: 130 }} title={rt.lastError}>
                                    {rt.lastError}
                                  </div>
                                ) : null}
                              </td>
                              <td className="vb-table-mono">
                                {a.providerId === "j3gb" ? "—" : a.planType || a.usage?.plan || "—"}
                              </td>
                              <td>
                                {a.providerId === "j3gb" || a.providerId === "deepseek" || a.usage?.balanceOnly || a.providerId === "qauth" ? (
                                  <BalanceCell usage={a.usage} />
                                ) : (
                                  <QuotaCell q={pickUsageQuota(a.usage)} />
                                )}
                                {a.providerId === "puter" && a.usage?.detail?.allowance != null ? (
                                  <div className="vb-mono-line" title={a.usage?.note}>
                                    {Number(a.usage.detail.used ?? 0).toFixed(2)} /{" "}
                                    {Number(a.usage.detail.allowance).toFixed(2)} {a.usage.detail.unit || "USD"}
                                  </div>
                                ) : (a.providerId === "qauth" || a.providerId === "puter") &&
                                  a.usage?.detail?.totalTokens != null ? (
                                  <div className="vb-mono-line" title={a.usage?.note}>
                                    {formatBigCount(a.usage.detail.totalTokens)} tokens
                                  </div>
                                ) : null}
                              </td>
                              <td>
                                {a.providerId === "j3gb" || a.usage?.balanceOnly ? (
                                  <span style={{ color: "var(--ink-500)" }}>—</span>
                                ) : (
                                  <QuotaCell q={pickWeeklyQuota(a.usage)} />
                                )}
                              </td>
                              <td className="vb-table-mono">
                                {a.usageUpdatedAt
                                  ? new Date(a.usageUpdatedAt).toLocaleTimeString(undefined, {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })
                                  : "—"}
                              </td>
                              <td className="is-right">
                                <div className="inline-flex items-center gap-0.5">
                                  {canUnlock ? (
                                    <button
                                      type="button"
                                      title="Clear quota / unlock account"
                                      disabled={busy}
                                      onClick={() => void clearAccountQuota(a.id)}
                                      className="vb-btn is-ghost is-icon is-sm"
                                      style={{ color: "var(--warn)" }}
                                    >
                                      <Unlock className="w-3.5 h-3.5" />
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    title="Refresh"
                                    onClick={() => void refreshUsage(a.id)}
                                    className="vb-btn is-ghost is-icon is-sm"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Delete"
                                    onClick={() => void deleteAccount(a.id)}
                                    className="vb-btn is-ghost is-danger is-icon is-sm"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {detailPane === "models" && (
              <section className="vb-card">
                <header className="vb-card-head">
                  <div className="vb-card-titles">
                    <span className="vb-card-title">Models</span>
                    <span className="vb-card-sub">
                      {filteredModels.length} available{modelsSource ? ` · ${modelsSource}` : ""}
                    </span>
                  </div>
                  <div className="vb-card-tools">
                    {providerAccounts.length > 0 && (
                      <select
                        value={modelsAccountId}
                        onChange={(e) => setModelsAccountId(e.target.value)}
                        className="vb-select"
                        style={{ height: 26, maxWidth: 180 }}
                        title="Account for live model list"
                      >
                        <option value="">Auto account</option>
                        {providerAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.email || a.name || a.id}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={modelsLoading}
                      onClick={() =>
                        selectedProviderId &&
                        void loadModels(selectedProviderId, modelsAccountId || undefined)
                      }
                      className="vb-btn is-sm"
                    >
                      {modelsLoading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      Refresh
                    </button>
                  </div>
                </header>

                <div className="vb-toolbar">
                  <div className="vb-search" style={{ flex: "0 1 220px" }}>
                    <Search />
                    <input
                      value={modelQuery}
                      onChange={(e) => setModelQuery(e.target.value)}
                      placeholder="Filter models…"
                      className="vb-input"
                      style={{ height: 26 }}
                    />
                  </div>
                  <input
                    value={newModelId}
                    onChange={(e) => setNewModelId(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addModelManual();
                    }}
                    placeholder="Add models (gpt-4o, claude… — comma or newline)"
                    className="vb-input"
                    style={{ flex: "1 1 220px", height: 26 }}
                  />
                  <button
                    type="button"
                    disabled={busy || !newModelId.trim()}
                    onClick={() => void addModelManual()}
                    className="vb-btn is-primary is-sm"
                  >
                    <Plus className="w-3 h-3" />
                    Add
                  </button>
                </div>

                {modelsWarning ? (
                  <div style={{ padding: "8px 14px", borderBottom: "1px solid var(--border)" }}>
                    <div className="vb-note">{modelsWarning}</div>
                  </div>
                ) : null}

                <div className="vb-table-wrap">
                  <table className="vb-table" style={{ minWidth: 620 }}>
                    <thead>
                      <tr>
                        <th>Tag / model</th>
                        <th>Bare id</th>
                        <th>Kind</th>
                        <th>Source</th>
                        <th className="is-right" style={{ width: 132 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {modelsLoading && filteredModels.length === 0 && (
                        <tr>
                          <td colSpan={5} style={{ padding: 14 }}>
                            <div className="vb-empty">Loading models…</div>
                          </td>
                        </tr>
                      )}
                      {!modelsLoading && filteredModels.length === 0 && (
                        <tr>
                          <td colSpan={5} style={{ padding: 14 }}>
                            <div className="vb-empty">No models — add one manually above.</div>
                          </td>
                        </tr>
                      )}
                      {filteredModels.map((m) => {
                        const tagged = m.taggedId || m.id;
                        return (
                          <tr key={tagged}>
                            <td>
                              <div className="vb-table-name" style={{ fontFamily: "var(--vb-mono)", fontSize: 11.5 }}>
                                {tagged}
                              </div>
                              {m.name && m.name !== m.id ? <div className="vb-mono-line">{m.name}</div> : null}
                            </td>
                            <td className="vb-table-mono">{m.id}</td>
                            <td>
                              <span className="vb-chip">{m.kind || "chat"}</span>
                            </td>
                            <td className="vb-table-mono">{m.source || "catalog"}</td>
                            <td className="is-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void copyText(tagged, tagged)}
                                  className={`vb-btn is-ghost is-sm ${copied === tagged ? "is-ok" : ""}`}
                                >
                                  {copied === tagged ? "Copied" : "Copy"}
                                </button>
                                {m.source === "manual" ? (
                                  <button
                                    type="button"
                                    onClick={() => void removeModelManual(m.id)}
                                    className="vb-btn is-ghost is-danger is-sm"
                                  >
                                    Del
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void importSingleModel(m.id)}
                                    className="vb-btn is-sm"
                                  >
                                    Add
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        </ChatMonoScroll>
      )}

      {showCustomForm && (
        <div
          className="fixed inset-0 z-50 grid place-items-center theme-scrim px-4 animate-fade-in"
          onClick={closeCustomModal}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="proxy-custom-provider-title"
            className="vb-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="vb-card-head">
              <div className="vb-card-titles">
                <span id="proxy-custom-provider-title" className="vb-card-title">
                  Add custom provider
                </span>
                <span className="vb-card-sub">OpenAI-compatible endpoint with multi-key rotation</span>
              </div>
              <div className="vb-card-tools">
                <button
                  type="button"
                  onClick={closeCustomModal}
                  className="vb-btn is-ghost is-icon is-sm"
                  title="Close"
                  aria-label="Close"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </header>

            <div className="vb-card-body">
              <label className="vb-field">
                <span className="vb-label">Name</span>
                <input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="My Router"
                  autoFocus
                  className="vb-input"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") closeCustomModal();
                  }}
                />
              </label>
              <label className="vb-field">
                <span className="vb-label">Endpoint</span>
                <input
                  value={customEndpoint}
                  onChange={(e) => setCustomEndpoint(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  className="vb-input"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void addCustomProvider();
                    if (e.key === "Escape") closeCustomModal();
                  }}
                />
              </label>
              <label className="vb-field">
                <span className="vb-label">Models (optional · comma or newline)</span>
                <textarea
                  value={customModelsText}
                  onChange={(e) => setCustomModelsText(e.target.value)}
                  placeholder={"gpt-4o\nclaude-3-5-sonnet"}
                  rows={3}
                  className="vb-textarea"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") closeCustomModal();
                  }}
                />
              </label>
            </div>

            <footer className="vb-modal-foot">
              <button type="button" onClick={closeCustomModal} className="vb-btn is-ghost">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !customName.trim() || !customEndpoint.trim()}
                onClick={() => void addCustomProvider()}
                className="vb-btn is-primary"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Add provider
              </button>
            </footer>
          </div>
        </div>
      )}
      {ctxMenu && (
        <>
          <div
            className="fixed inset-0 z-[120]"
            data-dev-ctx="own"
            onMouseDown={() => setCtxMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setCtxMenu(null);
            }}
          />
          <div
            className="fixed z-[121] min-w-[190px] rounded-lg p-1 shadow-xl"
            style={{
              left: Math.min(ctxMenu.x, window.innerWidth - 200),
              top: Math.min(ctxMenu.y, window.innerHeight - 70),
              background: "var(--surface-2)",
            }}
          >
            <button
              type="button"
              className="w-full h-8 px-2.5 rounded-md text-[12px] flex items-center gap-2 outline-none text-ink-900 hover:bg-ink-100"
              onClick={() => {
                const view = ctxMenu.view;
                setCtxMenu(null);
                if (typeof window.lopster?.openProxySubview === "function") {
                  void window.lopster.openProxySubview(view);
                } else {
                  setError(
                    "Popup window needs an app restart — main process/preload are not updated yet."
                  );
                }
              }}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open in new window
            </button>
          </div>
        </>
      )}
    </div>
  );
};
export { ProxyWorkspace };
