import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Braces,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Trash2,
} from "lucide-react";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import MarkdownContent from "../../shared/markdown/MarkdownContent";
import { VbCard as VbAgentCard } from "../proxy/SettingsSections";
import "../proxy/vibeSettings.css";

type Props = {
  pxBtn: string;
};

const EMPTY_HINT = "оставь ПУСТЫМ";
const ORIGINAL_NAME = "spaces-maui-sessions-samples";

export default function LocalAgentMcpPanel({ pxBtn }: Props) {
  const api = (window as any).lopster;
  const [state, setState] = useState<LocalAgentState | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [cfBusy, setCfBusy] = useState(false);
  const [cfPercent, setCfPercent] = useState(0);
  const [cfPhase, setCfPhase] = useState<string>("");
  /** Live phase of the start sequence ("жду /health…", "жду публичный URL…"). */
  const [phase, setPhase] = useState<string>("");
  const [ngrokInput, setNgrokInput] = useState("");
  const [ngrokBusy, setNgrokBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [redirectDraft, setRedirectDraft] = useState("");
  const [domainDraft, setDomainDraft] = useState("");

  const refresh = useCallback(async () => {
    const res = await api?.localAgentStatus?.();
    if (res?.ok && res.state) setState(res.state);
  }, [api]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15000);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Download progress of the cloudflared installer (main process streams it).
  useEffect(() => {
    const off = api?.onLocalAgentCloudflaredProgress?.((payload: any) => {
      if (!payload) return;
      setCfPhase(String(payload.phase || ""));
      setCfPercent(Number(payload.percent) || 0);
    });
    return () => off?.();
  }, [api]);

  // Start sequence phases — the reason a slow start is slow, instead of a mute spinner.
  useEffect(() => {
    const off = api?.onLocalAgentProgress?.((payload: any) => {
      if (!payload) return;
      setPhase(String(payload.text || payload.phase || ""));
      if (payload.phase === "error" && payload.text) setError(String(payload.text));
    });
    return () => off?.();
  }, [api]);

  // Watchdog: a hung invoke must never leave the buttons spinning forever.
  useEffect(() => {
    if (!starting) return undefined;
    const id = window.setTimeout(() => {
      setStarting(false);
      setPhase("");
      setError("Запуск не ответил за 100 секунд. Смотри cloudflared.err.log / server.err.log в папке агента.");
    }, 100_000);
    return () => window.clearTimeout(id);
  }, [starting]);

  const installCloudflared = async () => {
    setCfBusy(true);
    setError(null);
    setNotice(null);
    setCfPhase("download");
    setCfPercent(0);
    try {
      const res = await api?.localAgentInstallCloudflared?.();
      if (res?.state) setState(res.state);
      else await refresh();
      if (res?.ok) {
        setNotice(
          `cloudflared установлен${res?.version ? ` (${res.version})` : ""} — запусти MCP ещё раз, чтобы поднять туннель.`
        );
      } else {
        setError(res?.error || "Не удалось установить cloudflared");
      }
    } catch (e: any) {
      setError(e?.message || "Не удалось установить cloudflared");
    } finally {
      setCfBusy(false);
      setCfPhase("");
    }
  };

  const copy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      /* */
    }
  };

  const start = async () => {
    setStarting(true);
    setError(null);
    setNotice(null);
    setPhase("старт…");
    try {
      const res = await api?.localAgentStart?.();
      if (res?.state) setState(res.state);
      if (!res?.ok) setError(res?.error || "Не удалось запустить");
    } catch (e: any) {
      setError(e?.message || "Не удалось запустить MCP");
    } finally {
      setStarting(false);
      setPhase("");
    }
  };

  const stop = async () => {
    setStopping(true);
    setError(null);
    try {
      const res = await api?.localAgentStop?.();
      if (res?.state) setState(res.state);
    } catch (e: any) {
      setError(e?.message || "Не удалось остановить MCP");
    } finally {
      setStopping(false);
    }
  };

  /** OAuth2.0 живёт в main-процессе и поднимает свой туннель — это долгие секунды. */
  useEffect(() => {
    if (!oauthBusy) return undefined;
    const id = window.setTimeout(() => {
      setOauthBusy(false);
      setError("OAuth2.0 не ответил за 120 секунд — смотри cloudflared.err.log в папке local-agent-oauth (userData).");
    }, 120_000);
    return () => window.clearTimeout(id);
  }, [oauthBusy]);

  const startOauth = async () => {
    setOauthBusy(true);
    setError(null);
    setNotice(null);
    setPhase("поднимаю OAuth2.0…");
    try {
      const res = await api?.localAgentOauthStart?.();
      if (res?.state) setState(res.state);
      if (!res?.ok) setError(res?.error || "Не удалось поднять OAuth2.0");
      else setNotice("OAuth2.0 поднят — поля ниже готовы для клиента.");
    } catch (e: any) {
      setError(e?.message || "Не удалось поднять OAuth2.0");
    } finally {
      setOauthBusy(false);
      setPhase("");
    }
  };

  const stopOauth = async () => {
    setOauthBusy(true);
    setError(null);
    try {
      const res = await api?.localAgentOauthStop?.();
      if (res?.state) setState(res.state);
    } catch (e: any) {
      setError(e?.message || "Не удалось остановить OAuth2.0");
    } finally {
      setOauthBusy(false);
    }
  };

  const pickDir = async () => {
    const res = await api?.localAgentPickDir?.();
    if (res?.ok) await refresh();
  };

  const saveNgrok = async (value?: string) => {
    const token = String(value === undefined ? ngrokInput : value).trim();
    setNgrokBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api?.localAgentSetNgrokToken?.(token);
      if (res?.state) setState(res.state);
      if (!res?.ok) {
        setError(res?.error || "Не удалось сохранить ngrok-токен");
      } else {
        setNgrokInput("");
        setNotice(
          token
            ? "ngrok-токен сохранён — запусти MCP: если Cloudflare недоступен, туннель поднимется через ngrok."
            : "ngrok-токен удалён."
        );
      }
    } catch (e: any) {
      setError(e?.message || "Не удалось сохранить ngrok-токен");
    } finally {
      setNgrokBusy(false);
    }
  };

  /**
   * Static ngrok domain: with it the public URL is the same after every restart.
   * Empty value = reset, the next start gets a fresh random address.
   */
  const saveDomain = async (value?: string) => {
    const next = String(value === undefined ? domainDraft : value).trim();
    setNgrokBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api?.localAgentSetNgrokDomain?.(next);
      if (res?.state) setState(res.state);
      if (!res?.ok) {
        setError(res?.error || "Не удалось сохранить домен ngrok");
        return;
      }
      setDomainDraft(next);
      setNotice(
        next
          ? `Домен ${next} сохранён — перезапусти MCP/OAuth, адрес больше не изменится.`
          : "Домен сброшен: следующий запуск даст новый адрес."
      );
    } catch (e: any) {
      setError(e?.message || "Не удалось сохранить домен ngrok");
    } finally {
      setNgrokBusy(false);
    }
  };

  /** «Скинуть URL»: снимает домен и поднимает OAuth заново — адреса будут новые. */
  const resetOauthUrls = async () => {
    setOauthBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api?.localAgentSetNgrokDomain?.("");
      const res = await api?.localAgentOauthStart?.();
      if (res?.state) setState(res.state);
      if (!res?.ok) setError(res?.error || "Не удалось перезапустить OAuth2.0");
      else setNotice("Адреса сброшены — ниже уже новые значения.");
    } catch (e: any) {
      setError(e?.message || "Не удалось перезапустить OAuth2.0");
    } finally {
      setOauthBusy(false);
    }
  };

  const c = state?.connector;
  const running = Boolean(state?.running);
  const maskedToken = c?.token ? `${c.token.slice(0, 4)}${"•".repeat(Math.max(0, c.token.length - 8))}${c.token.slice(-4)}` : "";

  const connectorText = c
    ? [
        `Оригинальное название : ${ORIGINAL_NAME}`,
        `Name        : ${c.name}`,
        `URL         : ${c.url}`,
        `Transport   : ${c.transport}`,
        `Auth        : ${c.auth}   (Prefix: ${c.prefix})`,
        `Token       : ${c.token}`,
        `Header      : Authorization: ${c.prefix || "Bearer"} ${c.token}`,
        `Description : ${EMPTY_HINT}`,
      ].join("\n")
    : "";

  const mcpJsonSchema = c
    ? JSON.stringify(
        {
          mcpServers: {
            [c.name || "local-coding-agent"]: {
              url: c.url || `http://127.0.0.1:${state?.port || 8000}/mcp`,
              ...(c.token
                ? {
                    headers: {
                      Authorization: `${c.prefix || "Bearer"} ${c.token}`,
                    },
                  }
                : {}),
            },
          },
        },
        null,
        2
      )
    : "";

  const rows: Array<{ id: string; label: string; value: string; display?: string; copyable: boolean }> = c
    ? [
        { id: "orig", label: "Оригинальное название", value: ORIGINAL_NAME, copyable: true },
        { id: "name", label: "Name", value: c.name, copyable: true },
        { id: "url", label: "URL", value: c.url, display: c.url || "— запусти MCP —", copyable: Boolean(c.url) },
        { id: "transport", label: "Transport", value: c.transport, copyable: true },
        { id: "auth", label: "Auth", value: `${c.auth}   (Prefix: ${c.prefix})`, copyable: false },
        {
          id: "token",
          label: "Token",
          value: c.token,
          display: c.token ? (showToken ? c.token : maskedToken) : "— нет MCP_TOKEN в .env —",
          copyable: Boolean(c.token),
        },
        {
          id: "header",
          label: "Header",
          value: c.token ? `Authorization: ${c.prefix || "Bearer"} ${c.token}` : "",
          display: c.token
            ? `Authorization: ${c.prefix || "Bearer"} ${showToken ? c.token : maskedToken}`
            : "— нет MCP_TOKEN в .env —",
          copyable: Boolean(c.token),
        },
        { id: "desc", label: "Description", value: "", display: EMPTY_HINT, copyable: false },
      ]
    : [];

  const oauth = state?.oauth;
  const oauthFields = oauth?.fields;
  /** Redirect URI is editable: every client gives its own callback. */
  useEffect(() => {
    setRedirectDraft(oauthFields?.redirectUri || "");
  }, [oauthFields?.redirectUri]);

  useEffect(() => {
    setDomainDraft(state?.ngrok?.domain || "");
  }, [state?.ngrok?.domain]);

  const saveRedirectUri = async () => {
    const value = redirectDraft.trim();
    if (!value || value === oauthFields?.redirectUri) return;
    try {
      const res = await api?.localAgentOauthConfig?.({ redirectUri: value });
      if (res?.state) setState(res.state);
    } catch (e: any) {
      setError(e?.message || "Не удалось сохранить Redirect URI");
    }
  };

  const toggleOauthAutoStart = async () => {
    const next = !Boolean(state?.oauthAutoStart);
    setError(null);
    setNotice(null);
    try {
      const res = await api?.localAgentOauthConfig?.({ autoStart: next });
      if (res?.state) setState(res.state);
      setNotice(
        next
          ? "Автостарт OAuth2.0 (ngrok) включён — будет подниматься сам при запуске ComposeVC."
          : "Автостарт OAuth2.0 отключён."
      );
    } catch (e: any) {
      setError(e?.message || "Не удалось сохранить настройку автостарта");
    }
  };
  const maskedSecret = oauthFields?.clientSecret
    ? `${oauthFields.clientSecret.slice(0, 4)}${"•".repeat(Math.max(0, oauthFields.clientSecret.length - 8))}${oauthFields.clientSecret.slice(-4)}`
    : "";
  const oauthRows: Array<{ id: string; label: string; value: string; display?: string }> = oauthFields
    ? [
        { id: "oauth-mcp", label: "MCP URL", value: oauthFields.mcpUrl },
        { id: "oauth-auth", label: "Authorization URL", value: oauthFields.authorizationUrl },
        { id: "oauth-token", label: "Token URL", value: oauthFields.tokenUrl },
        { id: "oauth-param", label: "Auth URL Parameter", value: oauthFields.authUrlParameter },
        { id: "oauth-redirect", label: "Redirect URI", value: oauthFields.redirectUri },
        { id: "oauth-client", label: "Client ID", value: oauthFields.clientId },
        {
          id: "oauth-secret",
          label: "Client Secret",
          value: oauthFields.clientSecret,
          display: showSecret ? oauthFields.clientSecret : maskedSecret,
        },
        { id: "oauth-scopes", label: "Scopes", value: oauthFields.scopes },
      ]
    : [];
  const oauthText = oauthRows.map((row) => `${row.label}: ${row.value}`).join("\n");

  const statusLabel = starting
    ? "запуск…"
    : running
    ? state?.publicOk === false
      ? "on · туннель ещё прогревается"
      : "on"
    : state?.localOk
    ? "сервер on · туннеля нет"
    : "off";

  const statusTone = starting ? "busy" : running ? (state?.publicOk === false ? "warn" : "live") : state?.localOk ? "warn" : "off";
  const isUp = running || Boolean(state?.localOk) || Boolean(state?.tunnelRunning);
  const tunnelName = state?.tunnelProvider || (state?.ngrok?.running ? "ngrok" : "");
  const cf = state?.cloudflared;

  return (
    <div className="vb">
      <ChatMonoScroll className="vb-scroll" showScrollToBottom>
        <div className="vb-page">
          {/* ── hero: status, folder, start/stop ── */}
          <section className="vb-hero">
            <div className="vb-hero-top">
              <div className="vb-hero-text">
                <span className="vb-eyebrow">04 · Local agent</span>
                <h2 className="vb-hero-title">Local Coding Agent</h2>
                <span className="vb-hero-sub">
                  MCP server · {c?.transport || "streamable-http"} · port {state?.port || 8000}
                </span>
              </div>
              <div className="vb-hero-actions">
                <span className="vb-status" data-tone={statusTone}>
                  <i />
                  {statusLabel}
                </span>
                <button type="button" onClick={() => void refresh()} className="vb-btn is-icon" title="Обновить статус">
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
                {isUp ? (
                  <>
                    <button
                      type="button"
                      disabled={starting || stopping}
                      onClick={() => void start()}
                      className="vb-btn"
                      title="Перезапустить (новый URL)"
                    >
                      {starting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      Restart
                    </button>
                    <button
                      type="button"
                      disabled={starting || stopping}
                      onClick={() => void stop()}
                      className="vb-btn is-danger"
                    >
                      {stopping ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                      Stop MCP
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={starting || !state?.exists}
                    onClick={() => void start()}
                    className="vb-btn is-primary"
                  >
                    {starting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    {starting ? "Запускаю MCP…" : "Start MCP"}
                  </button>
                )}
              </div>
            </div>

            <div className="vb-path">
              <span className="vb-path-label">Папка</span>
              <code title={state?.agentDir}>{state?.agentDir || "…"}</code>
              <button type="button" onClick={() => void pickDir()} className="vb-btn is-sm" title="Выбрать папку агента">
                Сменить папку
              </button>
            </div>

            <div className="vb-stats">
              <div className="vb-stat">
                <span className="vb-stat-label">Сервер
                </span>
                <div className={`vb-stat-value ${state?.localOk ? "is-on" : ""}`}>{state?.localOk ? "on" : "off"}</div>
                <div className="vb-stat-hint">
                  :{state?.port || 8000}
                  {state?.serverPids?.length ? ` · pid ${state.serverPids.join(", ")}` : ""}
                </div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">Туннель
                </span>
                <div
                  className={`vb-stat-value ${
                    state?.tunnelRunning ? (state?.publicOk === false ? "is-warn" : "is-on") : ""
                  }`}
                >
                  {tunnelName || "—"}
                </div>
                <div className="vb-stat-hint">
                  {state?.tunnelRunning ? (state?.publicOk === false ? "прогревается…" : "публичный URL") : "не запущен"}
                </div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">OAuth2.0
                </span>
                <div className={`vb-stat-value ${oauth?.running ? "is-on" : ""}`}>
                  {oauthBusy ? "…" : oauth?.running ? oauth.provider || "on" : "off"}
                </div>
                <div className="vb-stat-hint">{state?.oauthAutoStart ? "автостарт on" : "автостарт off"}</div>
              </div>
              <div className="vb-stat">
                <span className="vb-stat-label">cloudflared
                </span>
                <div className={`vb-stat-value ${cf?.installed ? "is-on" : cf ? "is-warn" : ""}`}>
                  {cf?.installed ? cf.version || "ok" : cf ? "нет" : "—"}
                </div>
                <div className="vb-stat-hint" title={cf?.path || ""}>
                  {cf?.installed ? (cf.source === "local" ? "bin/" : "PATH") : "нужен для quick tunnel"}
                </div>
              </div>
            </div>
          </section>

          {starting && phase ? (
            <div className="vb-phase">
              <span title={phase}>{phase}</span>
              <div className="vb-progress is-indeterminate">
                <span />
              </div>
            </div>
          ) : null}

          {state && !state.exists ? (
            <div className="vb-banner is-error">
              <AlertTriangle className="w-4 h-4" />
              В этой папке нет server.py — выбери папку local-coding-agent.
            </div>
          ) : null}
          {error || state?.error ? (
            <div className="vb-banner is-error">
              <AlertTriangle className="w-4 h-4" />
              <span>{error || state?.error}</span>
            </div>
          ) : null}
          {notice ? (
            <div className="vb-banner is-ok">
              <CheckCircle2 className="w-4 h-4" />
              <span>{notice}</span>
            </div>
          ) : null}

          <div className="vb-grid">
            {/* ── left: what the client needs ── */}
            <div className="vb-col">
              {c ? (
                <VbAgentCard
                  title="Коннектор"
                  sub={c.url || "запусти MCP, чтобы получить URL"}
                  accent
                  tools={
                    <>
                      <button
                        type="button"
                        disabled={!mcpJsonSchema}
                        onClick={() => void copy(mcpJsonSchema, "mcp-json")}
                        className={`vb-btn is-sm ${copied === "mcp-json" ? "is-ok" : ""}`}
                        title="Скопировать JSON-схему MCP (формат mcpServers)"
                      >
                        {copied === "mcp-json" ? <Check className="w-3 h-3" /> : <Braces className="w-3 h-3" />}
                        {copied === "mcp-json" ? "Copied" : "JSON"}
                      </button>
                      <button
                        type="button"
                        disabled={!c.url}
                        onClick={() => void copy(connectorText, "all-conn")}
                        className={`vb-btn is-sm ${copied === "all-conn" ? "is-ok" : ""}`}
                        title="Скопировать все поля"
                      >
                        {copied === "all-conn" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        Всё
                      </button>
                    </>
                  }
                  foot="MCP и туннель продолжают работать после закрытия приложения — выключаются только кнопкой Stop MCP."
                >
                  <div className="vb-kv">
                    {rows.map((r) => (
                      <div key={r.id} className="vb-kv-row">
                        <span className="vb-kv-key" title={r.label}>
                          {r.label}
                        </span>
                        <span
                          className={`vb-kv-val ${r.id === "desc" || (!r.value && r.display) ? "is-dim" : ""}`}
                          title={r.id === "token" ? "" : r.display ?? r.value}
                        >
                          {r.display ?? r.value}
                        </span>
                        <span className="vb-kv-actions">
                          {r.id === "token" && c.token ? (
                            <button
                              type="button"
                              onClick={() => setShowToken((v) => !v)}
                              className="vb-btn is-ghost is-icon is-sm"
                              title={showToken ? "Скрыть" : "Показать"}
                            >
                              {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          ) : null}
                          {r.copyable ? (
                            <button
                              type="button"
                              onClick={() => void copy(r.value, r.id)}
                              className={`vb-btn is-ghost is-icon is-sm ${copied === r.id ? "is-ok" : ""}`}
                              title="Copy"
                            >
                              {copied === r.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          ) : null}
                        </span>
                      </div>
                    ))}
                  </div>
                </VbAgentCard>
              ) : null}

              {/* OAuth2.0: тот же публичный адрес отдаёт /authorize, /token и /mcp. */}
              <VbAgentCard
                title="OAuth2.0"
                sub={
                  oauthBusy
                    ? "старт…"
                    : oauth?.running
                    ? `${oauth.provider || "on"}${oauth.publicOk === false ? " · туннель прогревается…" : ""}`
                    : "/authorize + /token перед MCP"
                }
                tools={
                  <>
                    {oauth?.running ? (
                      <button
                        type="button"
                        disabled={oauthBusy}
                        onClick={() => void resetOauthUrls()}
                        className="vb-btn is-sm"
                        title="Скинуть домен и поднять заново — адреса будут новые"
                      >
                        Скинуть URL
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={oauthBusy || !state?.exists}
                      onClick={() => void (oauth?.running ? stopOauth() : startOauth())}
                      className={`vb-btn is-sm ${oauth?.running ? "is-danger" : "is-primary"}`}
                      title={
                        oauth?.running ? "Погасить OAuth2.0 и его туннель" : "Поднять /authorize + /token и туннель к MCP"
                      }
                    >
                      {oauthBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : oauth?.running ? (
                        <Square className="w-3 h-3" />
                      ) : (
                        <KeyRound className="w-3 h-3" />
                      )}
                      {oauthBusy ? "Поднимаю…" : oauth?.running ? "Остановить" : "Запустить"}
                    </button>
                  </>
                }
                foot={
                  <>
                    Один публичный адрес: /authorize и /token отвечает OAuth, /mcp проксируется в агента — тулзы работают
                    сразу после входа. Со статическим доменом ngrok адрес не меняется между запусками. Auth URL
                    Parameter — в формате &amp;key=value, Redirect URI подставь тот, что даёт клиент (принимаем
                    любой callback).
                  </>
                }
              >
                <div className="vb-switch-row">
                  <div>
                    <b>Автостарт с приложением</b>
                    <small>MCP-агент + OAuth2.0 + ngrok поднимаются сами при запуске ComposeVC</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(state?.oauthAutoStart)}
                    aria-label="Автостарт OAuth2.0"
                    disabled={!state?.exists}
                    onClick={() => void toggleOauthAutoStart()}
                    className="vb-switch"
                    title="Автоматически запускать MCP-агента, OAuth2.0 и туннель ngrok при каждом запуске ComposeVC"
                  >
                    <i aria-hidden="true" />
                  </button>
                </div>

                {oauth?.error ? (
                  <div className="vb-banner is-error">
                    <AlertTriangle className="w-4 h-4" />
                    <span>OAuth: {oauth.error}</span>
                  </div>
                ) : null}

                {oauth?.running && oauthRows.length ? (
                  <div className="vb-field">
                    <div className="vb-inline" style={{ justifyContent: "space-between" }}>
                      <span className="vb-label">Поля для клиента</span>
                      <button
                        type="button"
                        onClick={() => void copy(oauthText, "all-oauth")}
                        className={`vb-btn is-sm ${copied === "all-oauth" ? "is-ok" : ""}`}
                        title="Скопировать все поля"
                      >
                        {copied === "all-oauth" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        Все поля
                      </button>
                    </div>
                    <div className="vb-kv">
                      {oauthRows.map((row) => (
                        <div key={row.id} className="vb-kv-row">
                          <span className="vb-kv-key" title={row.label}>
                            {row.label}
                          </span>
                          {row.id === "oauth-redirect" ? (
                            <span className="vb-kv-val">
                              <input
                                type="text"
                                value={redirectDraft}
                                onChange={(event) => setRedirectDraft(event.target.value)}
                                onBlur={() => void saveRedirectUri()}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") void saveRedirectUri();
                                }}
                                spellCheck={false}
                                className="vb-input"
                                title="Callback, который даёт клиент — сохраняется по Enter или уходу из поля"
                              />
                            </span>
                          ) : (
                            <span className="vb-kv-val" title={row.display ?? row.value}>
                              {row.display ?? row.value}
                            </span>
                          )}
                          <span className="vb-kv-actions">
                            {row.id === "oauth-secret" ? (
                              <button
                                type="button"
                                onClick={() => setShowSecret((value) => !value)}
                                className="vb-btn is-ghost is-icon is-sm"
                                title={showSecret ? "Скрыть" : "Показать"}
                              >
                                {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                void copy(row.id === "oauth-redirect" ? redirectDraft.trim() : row.value, row.id)
                              }
                              className={`vb-btn is-ghost is-icon is-sm ${copied === row.id ? "is-ok" : ""}`}
                              title="Copy"
                            >
                              {copied === row.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </VbAgentCard>
            </div>

            {/* ── right: transport + prompt ── */}
            <div className="vb-col">
              {/* tunnel providers: Cloudflare first, ngrok when Cloudflare is blocked */}
              <VbAgentCard
                title="Туннель"
                sub={tunnelName ? `сейчас: ${tunnelName}` : "cloudflared → ngrok fallback"}
                tools={
                  <span className={`vb-chip ${state?.ngrok?.tokenPresent ? "is-on" : "is-off"}`}>
                    {state?.ngrok?.tokenPresent ? "ngrok ✓" : "ngrok —"}
                  </span>
                }
              >
                {state?.ngrok?.tokenPresent ? (
                  <>
                    <div className="vb-note">
                      Основной — cloudflared. Если Cloudflare недоступен, при старте автоматически поднимется ngrok.
                    </div>
                    <div className="vb-field">
                      <span className="vb-label">Статический домен</span>
                      <div className="vb-inline">
                        <input
                          type="text"
                          value={domainDraft}
                          onChange={(event) => setDomainDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void saveDomain();
                          }}
                          placeholder="my-agent.ngrok-free.app"
                          spellCheck={false}
                          className="vb-input"
                          title="dashboard.ngrok.com → Domains: бесплатный статический домен. С ним URL не меняется между запусками."
                        />
                        <button
                          type="button"
                          disabled={ngrokBusy || !domainDraft.trim()}
                          onClick={() => void saveDomain()}
                          className="vb-btn is-primary"
                          title="Привязать домен: MCP и OAuth будут на одном и том же адресе"
                        >
                          {ngrokBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                          Домен
                        </button>
                        <button
                          type="button"
                          disabled={ngrokBusy || (!domainDraft.trim() && !state?.ngrok?.domain)}
                          onClick={() => void saveDomain("")}
                          className="vb-btn"
                          title="Скинуть домен — следующий запуск даст новый адрес"
                        >
                          Скинуть
                        </button>
                      </div>
                      {state?.ngrok?.domain ? (
                        <span className="vb-mono-line">постоянный адрес: {state.ngrok.domain}</span>
                      ) : null}
                    </div>
                    <div className="vb-inline" style={{ justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        disabled={ngrokBusy}
                        onClick={() => void saveNgrok("")}
                        className="vb-btn is-danger is-sm"
                        title="Удалить сохранённый ngrok-токен"
                      >
                        <Trash2 className="w-3 h-3" />
                        Убрать токен ngrok
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="vb-field">
                    <span className="vb-label">ngrok authtoken</span>
                    <div className="vb-inline">
                      <input
                        type="text"
                        value={ngrokInput}
                        onChange={(event) => setNgrokInput(event.target.value)}
                        placeholder="вставь токен с dashboard.ngrok.com"
                        spellCheck={false}
                        className="vb-input"
                      />
                      <button
                        type="button"
                        disabled={ngrokBusy || !ngrokInput.trim()}
                        onClick={() => void saveNgrok()}
                        className="vb-btn is-primary"
                        title="Сохранить токен (локально, в настройках приложения)"
                      >
                        {ngrokBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        Сохранить
                      </button>
                      <button
                        type="button"
                        onClick={() => void api?.openExternal?.("https://dashboard.ngrok.com/get-started/your-authtoken")}
                        className="vb-btn"
                        title="Открыть dashboard.ngrok.com и скопировать Your Authtoken"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Получить
                      </button>
                    </div>
                    <span className="vb-note">Запасной туннель, если Cloudflare заблокирован сетью.</span>
                  </div>
                )}
                {state?.ngrok?.error ? (
                  <div className="vb-banner is-error">
                    <AlertTriangle className="w-4 h-4" />
                    <span>ngrok: {state.ngrok.error}</span>
                  </div>
                ) : null}

                {/* cloudflared: a quick tunnel cannot start without the Cloudflare binary. */}
                {cf && !cf.installed ? (
                  <>
                    <div className="vb-divider" />
                    <div className="vb-inline">
                      <span className="vb-note" style={{ flex: "1 1 200px" }}>
                        {cfBusy
                          ? cfPhase === "verify"
                            ? "Проверяю бинарник…"
                            : `Скачиваю cloudflared… ${cfPercent}%`
                          : "cloudflared не найден — без него туннель не поднимется."}
                      </span>
                      <button
                        type="button"
                        disabled={cfBusy || !state?.exists}
                        onClick={() => void installCloudflared()}
                        className="vb-btn is-primary"
                        title="Скачать cloudflared в папку агента (bin/)"
                      >
                        {cfBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                        {cfBusy ? "Установка…" : "Установить cloudflared"}
                      </button>
                    </div>
                    {cfBusy ? (
                      <div className="vb-progress">
                        <span style={{ width: `${Math.max(0, Math.min(100, cfPercent))}%` }} />
                      </div>
                    ) : null}
                  </>
                ) : null}
              </VbAgentCard>

              {/* instruction */}
              {state?.instruction ? (
                <VbAgentCard
                  title="Промт для Notion Agent"
                  sub="вставь в инструкции агента"
                  tools={
                    <button
                      type="button"
                      onClick={() => void copy(state.instruction, "prompt")}
                      className={`vb-btn is-sm ${copied === "prompt" ? "is-ok" : ""}`}
                    >
                      {copied === "prompt" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copied === "prompt" ? "Скопировано" : "Копировать"}
                    </button>
                  }
                >
                  <ChatMonoScroll className="vb-prompt-scroll" showScrollToBottom scrollToBottomLabel="В конец промта">
                    <div className="proxy-prompt-md">
                      <MarkdownContent content={state.instruction} />
                    </div>
                  </ChatMonoScroll>
                </VbAgentCard>
              ) : null}
            </div>
          </div>
        </div>
      </ChatMonoScroll>
    </div>
  );
}
